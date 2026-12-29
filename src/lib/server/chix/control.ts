// Controlled replacements: existing files are only replaced by Upgrades, newly added titles
// get the right profile before they are searched for, and profile decisions are locked.
import type { ArrInstance } from '$db/queries/arrInstances.ts';
import { RadarrClient } from '$arr/clients/radarr.ts';
import { SonarrClient } from '$arr/clients/sonarr.ts';
import type { ArrQualityProfile, RadarrMovie, SonarrSeries } from '$arr/types.ts';
import type { Settings, Secrets } from '$shared/chix/settings.ts';
import {
	decisionClosed,
	decisionDue,
	maxReplacementGB,
	nextMissing,
	worthSearching,
	type Choice,
	type Decision
} from '$shared/chix/control.ts';
import { db } from '$db/db.ts';
import { budget, day, history, hour, put, settings, state } from './store.ts';
import { library, type Arr } from './library.ts';
import { enrich } from './providers.ts';
import { assign, preview, type Row } from './profiles.ts';
import { tierOf } from './classification.ts';
import { effective } from './tiers.ts';
import { fillSeasons } from './seasons.ts';
import { fixAudio } from './audio.ts';

const GRAB = 'upgrade-grab';
const SEARCH = 'new-search';
const WINDOW = 'control:window';
const COUNTS = 'control:counts';
const MISSED = 'control:missed';
const SEASONS = 'control:seasons';
const MISSING = 'control:missing';

/** Records settled decisions. Titles held on missing metadata stay open. */
export function remember(id: number, rows: Row[], now = Date.now()) {
	const map = state<Record<string, Decision>>(id, 'control:decisions', {});
	let changed = false;
	for (const r of rows) {
		if (!r.external || !r.decided || r.error || r.unmapped || r.target !== r.current) continue;
		const d = map[r.external];
		if (decisionClosed(d, now)) continue;
		map[r.external] = d
			? { ...d, target: r.target, due: 0 }
			: { target: r.target, time: now, due: decisionDue(r.facts.released, now) };
		changed = true;
	}
	if (changed) put(id, 'control:decisions', map);
}

type Window = { series: number; time: number };
/** Search commands are followed for up to an hour. Older windows were interrupted. */
const openWindow = (id: number) => {
	const w = state<Window | null>(id, WINDOW, null);
	return w && Date.now() - w.time < 2 * hour ? w : null;
};
const monitor = (c: SonarrClient, episodeIds: number[], monitored: boolean) =>
	c.put('/api/v3/episode/monitor', { episodeIds, monitored });

/**
 * Stops monitoring whatever already has a file, so RSS and Arr's own searches cannot
 * replace it. Missing and future episodes and movies stay monitored.
 */
export async function protect(
	a: ArrInstance,
	c: Arr,
	rows: (RadarrMovie | SonarrSeries)[]
): Promise<number> {
	let count = 0;
	if (c instanceof RadarrClient) {
		const ids = (rows as RadarrMovie[]).filter((m) => m.hasFile && m.monitored).map((m) => m.id);
		for (let i = 0; i < ids.length; i += 500) {
			const movieIds = ids.slice(i, i + 500);
			await c.put('/api/v3/movie/editor', { movieIds, monitored: false });
			count += movieIds.length;
		}
	} else {
		const busy = openWindow(a.id)?.series;
		// Reading every series' episodes is slow, so only series whose files changed are read,
		// plus everything once a day.
		const saved = state<{ time: number; files: Record<number, string> }>(a.id, COUNTS, {
			time: 0,
			files: {}
		});
		const full = Date.now() - saved.time >= day;
		const next = { time: full ? Date.now() : saved.time, files: { ...saved.files } };
		try {
			for (const s of rows as SonarrSeries[]) {
				if (s.id === busy) {
					delete next.files[s.id];
					continue;
				}
				const files = s.statistics?.episodeFileCount;
				const mark = `${files}:${s.statistics?.sizeOnDisk}`;
				if (files === 0 || (!full && files != null && saved.files[s.id] === mark)) continue;
				const ids = (await c.getEpisodes(s.id))
					.filter((e) => e.hasFile && e.monitored)
					.map((e) => e.id);
				if (ids.length) await monitor(c as SonarrClient, ids, false);
				count += ids.length;
				next.files[s.id] = mark;
			}
		} catch (e) {
			// Keep the progress, but let the next check read the remaining series.
			next.time = saved.time;
			throw e;
		} finally {
			put(a.id, COUNTS, next);
		}
	}
	if (count)
		history(
			a.id,
			{ id: 0, title: a.name },
			'monitoring',
			'applied',
			`${count} ${a.type === 'radarr' ? 'movies' : 'episodes'} with a file are no longer monitored`
		);
	return count;
}

/** Lets one series be searched, and closes it again whatever happens to the search. */
export async function duringWindow<T>(
	id: number,
	c: SonarrClient,
	series: number,
	run: () => Promise<T>
) {
	const ids = (await c.getEpisodes(series)).filter((e) => e.hasFile).map((e) => e.id);
	// Forgetting the series first means an interrupted window is closed by a later check.
	const counts = state<{ time: number; files: Record<number, string> }>(id, COUNTS, {
		time: 0,
		files: {}
	});
	delete counts.files[series];
	put(id, COUNTS, counts);
	put(id, WINDOW, { series, time: Date.now() });
	try {
		if (ids.length) await monitor(c, ids, true);
		return await run();
	} finally {
		if (ids.length) await monitor(c, ids, false);
		put(id, WINDOW, null);
	}
}

type Pending = Record<number, { since: number; ready?: boolean }>;
const released = (row: RadarrMovie | SonarrSeries, movie: boolean, now: number) => {
	// A manual search skips the delay profile, so fresh releases are left to RSS.
	const past = (v?: string) => !!v && Date.parse(v) < now - day;
	if (!movie) {
		const last = (row as SonarrSeries).previousAiring;
		return past(last);
	}
	const m = row as RadarrMovie;
	return (
		m.status === 'released' &&
		(past(m.digitalRelease) ||
			past(m.physicalRelease) ||
			(m.year ?? 9999) < new Date(now).getFullYear() - 1)
	);
};
/** Gives titles added since the last check their profile, then searches for each once. */
export async function newTitles(
	a: ArrInstance,
	c: Arr,
	s: Settings,
	secrets: Secrets,
	rows: (RadarrMovie | SonarrSeries)[],
	now = Date.now()
) {
	const out: string[] = [];
	const movie = a.type === 'radarr';
	const saved = state<number[] | null>(a.id, 'control:known', null);
	if (!saved) {
		// Everything already in the library belongs to the ordinary schedule.
		put(
			a.id,
			'control:known',
			rows.map((r) => r.id)
		);
		return out;
	}
	const known = new Set(saved);
	const byId = new Map(rows.map((r) => [r.id, r]));
	const pending = state<Pending>(a.id, 'control:pending', {});
	for (const id of Object.keys(pending)) if (!byId.has(Number(id))) delete pending[Number(id)];
	for (const r of rows)
		if (!known.has(r.id)) {
			pending[r.id] ??= { since: now };
			known.add(r.id);
		}
	const store = () => {
		put(
			a.id,
			'control:known',
			[...known].filter((id) => byId.has(id))
		);
		put(a.id, 'control:pending', pending);
	};
	// Saved before any write so an interrupted run continues instead of starting over.
	store();
	const waiting = Object.entries(pending).filter(([, p]) => !p.ready);
	for (const [key, p] of waiting.slice(0, 25)) {
		const id = Number(key);
		const lib = await library(a, c, s, true, id);
		await enrich(a.id, lib.items, s, secrets, id);
		const [row] = preview(a.id, lib, s, false, true);
		// Without metadata the title keeps its starting profile. After a day it is let through.
		if ((row.error || !row.decided) && now - p.since < day) continue;
		if (!row.error && row.decided && row.target !== row.current && !row.blocked)
			out.push(
				...(await assign(
					a,
					c,
					s,
					lib,
					[{ id, external: row.external, current: row.current, target: row.target }],
					false,
					true
				))
			);
		if (s.lockDecisions) {
			const after = await library(a, c, s, true, id);
			await enrich(a.id, after.items, s, secrets, id);
			remember(a.id, preview(a.id, after, s, false, true), now);
		}
		p.ready = true;
		store();
	}
	for (const [key, p] of Object.entries(pending)) {
		if (!p.ready) continue;
		const id = Number(key);
		const row = byId.get(id)!;
		const has = movie
			? (row as RadarrMovie).hasFile
			: ((row as SonarrSeries).statistics?.episodeFileCount ?? 0) > 0;
		if (has || !row.monitored || !s.newPerDay) {
			delete pending[id];
			continue;
		}
		if (!released(row, movie, now) || budget(a.id, SEARCH) >= s.newPerDay) continue;
		// Logged first: a failed call must never turn into repeated searches.
		history(a.id, row, SEARCH, 'applied', 'Searched once after the profile was set');
		delete pending[id];
		store();
		if (movie) await (c as RadarrClient).searchMovies([id]);
		else await (c as SonarrClient).searchSeries(id);
		out.push(`${row.title} · searched`);
	}
	store();
	return out;
}

/**
 * Slowly works through monitored titles without a file. Only releases Arr itself accepts are
 * used. For series, one release group is preferred for all seasons when that is turned on.
 */
export async function searchMissing(
	a: ArrInstance,
	c: Arr,
	s: Settings,
	rows: (RadarrMovie | SonarrSeries)[],
	now = Date.now()
) {
	if (!s.missingPerDay) return [];
	const movie = a.type === 'radarr';
	const saved = state<Record<number, number>>(a.id, MISSING, {});
	const pending = state<Pending>(a.id, 'control:pending', {});
	const titles = rows
		.filter((r) => {
			if (!r.monitored || pending[r.id] || !released(r, movie, now)) return false;
			if (movie) return !(r as RadarrMovie).hasFile;
			// Monitored episodes that have aired, against those with a file.
			const n = (r as SonarrSeries).statistics;
			return !!n && n.episodeFileCount < n.episodeCount;
		})
		.map((r) => ({
			id: r.id,
			row: r,
			votes: movie
				? ((r as RadarrMovie).ratings?.imdb?.votes ?? 0)
				: ((r as SonarrSeries).ratings?.votes ?? 0)
		}));
	const ids = new Set(rows.map((r) => r.id));
	const searched = Object.fromEntries(
		Object.entries(saved).filter(([id, t]) => ids.has(Number(id)) || now - t < day)
	);
	const out: string[] = [];
	for (const t of nextMissing(titles, searched, s, now)) {
		// Saved first: a failed call must never turn into repeated searches.
		searched[t.id] = now;
		put(a.id, MISSING, searched);
		history(a.id, t.row, 'missing-search', 'applied', 'Searched because it has no file');
		if (movie) await (c as RadarrClient).searchMovies([t.id]);
		else if (s.sameGroup) {
			const series = t.row as SonarrSeries;
			const { grabbed, errors } = await fillSeasons(c as SonarrClient, series, s.groupScorePercent);
			for (const g of grabbed)
				history(a.id, series, 'missing-grab', 'applied', `S${g.season} · ${g.release.title}`);
			for (const e of errors) history(a.id, series, 'missing-search', 'failed', e);
		} else await (c as SonarrClient).searchSeries(t.id);
		out.push(`${t.row.title} · searched`);
	}
	return out;
}

/** The light check between full evaluations: one library list, no file details. */
export async function check(a: ArrInstance, c: Arr, s: Settings, secrets: Secrets) {
	const rows = c instanceof RadarrClient ? await c.getMovies() : await c.getAllSeries();
	const results: string[] = [];
	if (s.guardFiles) {
		const n = await protect(a, c, rows);
		if (n) results.push(`${n} protected`);
	}
	if (s.enabled && s.newTitles) results.push(...(await newTitles(a, c, s, secrets, rows)));
	if (s.enabled) results.push(...(await searchMissing(a, c, s, rows)));
	if (s.enabled && s.checkAudio && c instanceof RadarrClient)
		results.push(...(await fixAudio(a, c, s, rows as RadarrMovie[])));
	return results;
}

/** Size and repeat limits for Upgrades. Undefined when controlled replacement is off. */
export function controller(id: number, profiles: ArrQualityProfile[]) {
	const { config: s } = settings(id);
	if (!s.guardFiles) return undefined;
	const c = effective(id, s.classification, profiles);
	const replaced = new Map(
		db
			.query<{ item: number; n: number }>(
				'SELECT item, COUNT(*) n FROM chix_history WHERE instance=? AND kind=? GROUP BY item',
				id,
				GRAB
			)
			.map((r) => [r.item, r.n])
	);
	const missed = state<Record<number, number>>(id, MISSED, {});
	const seasons = state<Record<string, number>>(id, SEASONS, {});
	const tier = (profile: number) => tierOf(c, profile);
	return {
		eligible(t: {
			id: number;
			profile: number;
			bytes: number;
			hours: number;
			resolution?: number;
		}) {
			if (s.maxReplace && (replaced.get(t.id) ?? 0) >= s.maxReplace) return false;
			const k = tier(t.profile);
			return worthSearching(t.bytes / 1e9, t.hours, k ? c.tiers[k].target : undefined, s, k);
		},
		/** The saving rule and movie size limit, and the tier's Max GB/h. */
		choice(t: {
			profile: number;
			bytes: number;
			hours: number;
			resolution?: number;
			score: number;
		}): Choice {
			const k = tier(t.profile);
			const saving = maxReplacementGB(t.bytes / 1e9, s, k);
			const max = Math.min(k && t.hours > 0 ? c.tiers[k].max * t.hours : Infinity, c.maxMovieGB);
			return {
				limit: saving,
				max,
				score: t.score,
				resolution: t.resolution,
				minSeeders: s.minSeeders
			};
		},
		tries: s.maxTries,
		sameGroup: s.sameGroup,
		groupScorePercent: s.groupScorePercent,
		saveGB: s.saveGB,
		/** Limits for one season, or undefined when it is small enough or was replaced already. */
		season(
			series: number,
			season: number,
			t: { profile: number; bytes: number; hours: number; resolution?: number; score: number }
		): Choice | undefined {
			const k = tier(t.profile);
			if (!k || !(t.hours > 0)) return undefined;
			if (s.maxReplace && (seasons[`${series}:${season}`] ?? 0) >= s.maxReplace) return undefined;
			// The smallest saving in GB applies to the series, so a season only needs the share.
			const limits = { savePercent: s.savePercent, saveGB: 1 };
			const size = t.bytes / 1e9;
			if (!worthSearching(size, t.hours, c.tiers[k].target, limits, k)) return undefined;
			return {
				limit: maxReplacementGB(size, limits, k),
				max: c.tiers[k].max * t.hours,
				score: t.score,
				resolution: t.resolution,
				minSeeders: s.minSeeders
			};
		},
		seasonGrabbed(series: number, season: number) {
			const key = `${series}:${season}`;
			seasons[key] = (seasons[key] ?? 0) + 1;
			put(id, SEASONS, seasons);
		},
		seriesGrabbed(
			item: { id: number; title: string },
			releases: { mappedSeasonNumber: number | null; releaseGroup: string | null }[]
		) {
			const text = releases.map((r) => `S${r.mappedSeasonNumber} ${r.releaseGroup ?? 'no group'}`);
			history(id, item, 'season-grab', 'applied', text.join(', ').slice(0, 500));
		},
		/** True when a movie that was searched without a match may be tried again. */
		due(item: number, now = Date.now()) {
			if (replaced.get(item)) return false;
			return now - (missed[item] ?? 0) >= s.retryDays * day;
		},
		missed(item: number, now = Date.now()) {
			missed[item] = now;
			put(id, MISSED, missed);
		},
		grabbed(item: { id: number; title: string }, release: string) {
			history(id, item, GRAB, 'applied', release.slice(0, 500));
		}
	};
}
