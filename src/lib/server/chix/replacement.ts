import { db } from '$db/db.ts';
import { RadarrClient } from '$arr/clients/radarr.ts';
import type { ArrInstance } from '$db/queries/arrInstances.ts';
import { csv } from '$shared/chix/rules.ts';
import type { Settings } from '$shared/chix/settings.ts';
import {
	type Arr,
	type Library,
	type Media,
	type Profile,
	type Title,
	GB,
	library,
	delay
} from './library.ts';
import { excluded } from './profiles.ts';
import { hash, roots } from './files.ts';
import { preflight } from './subtitles.ts';
import {
	budget,
	ensure,
	finish,
	history,
	hour,
	paused,
	Problem,
	writable,
	type Entry,
	state,
	put
} from './store.ts';

export interface Release {
	guid: string;
	indexerId: number;
	title: string;
	size: number;
	approved: boolean;
	downloadAllowed?: boolean;
	rejected: boolean;
	temporarilyRejected: boolean;
	rejections: string[];
	customFormatScore: number;
	quality: { quality: { id: number; resolution: number } };
	customFormats?: { name: string }[];
	edition?: string;
	mappedMovieId?: number;
	mappedSeriesId?: number | null;
	mappedSeasonNumber?: number | null;
	mappedEpisodeNumbers?: number[] | null;
	mappedEpisodeInfo?: { id: number; seasonNumber: number; episodeNumber: number }[] | null;
	fullSeason?: boolean;
}
function group(p: Profile, id?: number) {
	if (id == null) return -1;
	return (
		p.items?.findIndex(
			(q) =>
				q.id === id || q.quality?.id === id || q.items?.some((child) => child.quality?.id === id)
		) ?? -1
	);
}
export function normalizedGB(
	bytes: number,
	episodes: number,
	runtime: number | undefined,
	perMinutes: number
) {
	ensure(
		episodes > 0 && (!perMinutes || (runtime && runtime > 0)),
		'Missing runtime or episode count'
	);
	return (bytes / GB / episodes) * (perMinutes ? perMinutes / runtime! : 1);
}
export function assess(t: Title, p: Profile, r: Release, s: Settings, season?: number) {
	ensure(
		r.approved === true &&
			r.downloadAllowed === true &&
			r.rejected === false &&
			r.temporarilyRejected === false &&
			Array.isArray(r.rejections) &&
			!r.rejections.length,
		r.rejections?.length
			? 'Arr rejected · ' +
					r.rejections
						.join(' · ')
						.replace(/https?:\/\/\S+|(?:apikey|token|key)=[^\s]+/gi, '[redacted]')
						.slice(0, 260)
			: 'No explicit Arr approval'
	);
	ensure(Number.isSafeInteger(r.size) && r.size > 0, 'Size unknown or unreliable');
	ensure(
		r.guid && r.indexerId > 0 && r.title && Number.isFinite(r.customFormatScore),
		'Missing release ID or score'
	);
	ensure(t.facts.monitored === true && !excluded(t, s), 'Locked, unmonitored or excluded');
	ensure(
		p?.id === t.current &&
			p.upgradeAllowed &&
			Number.isFinite(p.minFormatScore) &&
			Number.isFinite(p.cutoffFormatScore),
		'Profile not upgradeable or incomplete'
	);
	const quality = r.quality?.quality;
	const rank = group(p, quality?.id),
		cutoff = group(p, p.cutoff);
	ensure(
		rank >= 0 && p.items![rank].allowed === true && cutoff >= 0,
		'Unknown quality, cutoff or disallowed group'
	);
	let files: Media[],
		count = 1;
	if (season == null) {
		ensure(
			r.mappedMovieId === t.id && t.files.length === 1 && t.files[0].kind === 'movie',
			'Ambiguous movie mapping'
		);
		ensure(
			(r.edition ?? '').trim().toLowerCase() === t.files[0].edition.toLowerCase(),
			'Different movie edition'
		);
		files = t.files;
	} else {
		ensure(
			r.mappedSeriesId === t.id && r.mappedSeasonNumber === season,
			'Ambiguous series mapping'
		);
		ensure(Array.isArray(r.mappedEpisodeNumbers), 'Missing mapped episodes');
		const numbers = new Set(r.mappedEpisodeNumbers);
		ensure(
			numbers.size === r.mappedEpisodeNumbers.length,
			'Duplicate or cross-season episode mapping'
		);
		const all = t.episodes.filter((e) => e.seasonNumber === season);
		const eps = all.filter((e) => numbers.has(e.episodeNumber));
		ensure(
			numbers.size > 0 &&
				eps.length === numbers.size &&
				(!r.fullSeason || eps.length === all.length) &&
				eps.every((e) => e.hasFile && e.monitored),
			'Incomplete or missing episodes in pack'
		);
		// Sonarr takes mappedSeasonNumber from only the first mapped episode.
		// Validate every member of a pack against the live episode IDs.
		if (r.fullSeason || numbers.size > 1 || r.mappedEpisodeInfo != null) {
			const mapped = r.mappedEpisodeInfo;
			ensure(
				Array.isArray(mapped) && mapped.length === eps.length,
				'Incomplete pack identity. Check Sonarr episode mapping support.'
			);
			const expected = new Map(eps.map((e) => [e.id, e.episodeNumber]));
			for (const e of mapped) {
				ensure(
					e.seasonNumber === season && expected.has(e.id) && expected.get(e.id) === e.episodeNumber,
					'Mismatched season or episode ID'
				);
				expected.delete(e.id);
			}
			ensure(!expected.size, 'Incomplete pack mapping');
		}
		const ids = new Set(eps.map((e) => e.episodeFileId));
		files = t.files.filter((f) => ids.has(f.file));
		count = eps.length;
		ensure(
			files.length === ids.size &&
				files.every(
					(f) =>
						f.episodes.length &&
						f.episodes.every((e) => e.seasonNumber === season && numbers.has(e.episodeNumber))
				),
			'Partial multi-episode file'
		);
	}
	for (const f of files) {
		const old = group(p, f.quality);
		ensure(
			old >= 0 && rank >= old && Number.isFinite(f.score) && f.size > 0,
			'Quality downgrade or unknown original'
		);
		ensure(old < cutoff || f.score! < p.cutoffFormatScore, 'Profile cutoff met');
		ensure(
			r.customFormatScore >= Math.max(s.minScore, p.minFormatScore) &&
				r.customFormatScore - f.score! >= Math.max(s.improvement, p.minUpgradeFormatScore ?? 1),
			'Insufficient score improvement'
		);
	}
	const before = files.reduce((sum, f) => sum + f.size, 0),
		saving = before - r.size;
	const normalized = normalizedGB(r.size, count, files[0].runtime, s.perMinutes);
	ensure(
		saving > 0 && saving >= s.minGB * GB && (100 * saving) / before >= s.minPercent,
		'Below required savings'
	);
	ensure(!s.maxGB || normalized <= s.maxGB, 'Above maximum size');
	ensure(
		!csv(s.resolutions).length || csv(s.resolutions).includes(String(quality.resolution)),
		'Resolution outside policy'
	);
	const tokens = new Set(
		[r.title, ...(r.customFormats ?? []).map((f) => f.name)]
			.join(' ')
			.toLowerCase()
			.split(/[^a-z0-9+]+/)
	);
	const aliases: Record<string, string[]> = {
		hevc: ['hevc', 'h265', 'x265'],
		avc: ['avc', 'h264', 'x264'],
		hdr: ['hdr', 'hdr10', 'hdr10+'],
		dv: ['dv', 'dovi']
	};
	for (const target of [csv(s.codecs), csv(s.hdr)])
		ensure(
			!target.length ||
				target.some((key) =>
					(Object.hasOwn(aliases, key) ? aliases[key] : [key]).some((k) => tokens.has(k))
				),
			'Codec or HDR not identified'
		);
	const preferred =
		(!s.rangeMin || normalized >= s.rangeMin) && (!s.rangeMax || normalized <= s.rangeMax);
	return {
		token: hash(
			JSON.stringify([
				t.id,
				t.external,
				t.current,
				files.map((f) => [f.file, f.size, f.score, f.identity, f.episodes.map((e) => e.id)]),
				r.guid,
				r.indexerId,
				r.title,
				r.size,
				r.customFormatScore,
				quality.id,
				season
			])
		),
		title: r.title,
		score: r.customFormatScore,
		size: r.size,
		episodeCount: count,
		perEpisode: r.size / count,
		before,
		saving,
		preferred,
		files: files.map((f) => ({ identity: f.identity, file: f.file }))
	};
}
export type Offer = ReturnType<typeof assess>;
const active = (id: number) =>
	db.query<Entry>(
		"SELECT * FROM chix_history WHERE instance=? AND kind='replacement' AND status IN ('pending','submitted','uncertain')",
		id
	);
export function limit(id: number, t: Title, s: Settings) {
	if (active(id).length >= s.concurrent || active(id).some((e) => e.item === t.id))
		return 'Replacement in flight';
	if (budget(id, 'replacement') >= s.daily) return 'Daily limit';
	if (
		db.queryFirst(
			"SELECT 1 FROM chix_history WHERE instance=? AND item=? AND kind='replacement' AND time>?",
			id,
			t.id,
			Date.now() - s.replaceHours * hour
		)
	)
		return 'Replacement cooldown';
	if (
		db.queryFirst(
			"SELECT 1 FROM chix_history WHERE instance=? AND item=? AND kind='profile' AND status IN ('uncertain','pending')",
			id,
			t.id
		)
	)
		return 'Verify profile first';
	return excluded(t, s);
}
export async function search(
	id: number,
	c: Arr,
	t: Title,
	p: Profile,
	s: Settings,
	season?: number
) {
	ensure(!paused() && budget(id, 'search') < s.searches, 'Search budget exhausted or paused.');
	ensure(t.files.length && Number.isSafeInteger(t.id) && t.id > 0, 'Existing files required.');
	if (!(c instanceof RadarrClient))
		ensure(Number.isSafeInteger(season) && season! >= 0, 'Select a season.');
	history(id, t, 'search', 'requested', season == null ? 'Movie releases' : `Season ${season}`);
	const releases: Release[] =
		c instanceof RadarrClient ? await c.getReleases(t.id) : await c.getReleases(t.id, season!);
	const offers: { offer: Offer; release: Release }[] = [];
	const reasons = new Map<string, number>();
	for (const release of releases) {
		try {
			offers.push({ offer: assess(t, p, release, s, season), release });
		} catch (e) {
			const reason = e instanceof Problem ? e.message : 'Incomplete release metadata';
			reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
		}
	}
	offers.sort(
		(a, b) =>
			Number(b.offer.preferred) - Number(a.offer.preferred) ||
			b.offer.saving - a.offer.saving ||
			b.offer.score - a.offer.score ||
			a.offer.token.localeCompare(b.offer.token)
	);
	return { offers, reasons: Array.from(reasons.entries()).slice(0, 15) };
}
export async function replace(
	a: ArrInstance,
	c: Arr,
	s: Settings,
	item: number,
	season?: number,
	approved?: string
) {
	writable(a.id, s);
	ensure(s.replace && (approved || s.autoReplace), 'Replacement disabled or not approved.');
	const current = await library(a, c, s, true, item);
	const t = current.items[0];
	ensure(t && t.id === item, 'Title changed');
	const block = limit(a.id, t, s);
	ensure(!block, block);
	const p = current.profiles.find((p) => p.id === t.current)!;
	const { offers } = await search(a.id, c, t, p, s, season);
	const selected = approved ? offers.find((o) => o.offer.token === approved) : offers[0];
	if (!selected && !approved) return false;
	ensure(selected, 'Candidate changed or rejected. Search again.');
	const { offer, release } = selected;
	const check = await library(a, c, s, true, item);
	const now = check.items[0];
	ensure(
		assess(
			now,
			check.profiles.find((q) => q.id === now.current)!,
			release,
			s,
			season
		).token === offer.token,
		'Stale candidate'
	);
	const queue = await c.get<{
		totalRecords: number;
		records: { movieId?: number; seriesId?: number }[];
	}>('/api/v3/queue?page=1&pageSize=500');
	ensure(
		queue.totalRecords <= queue.records.length &&
			queue.records.every((x) => (x.movieId ?? x.seriesId) !== item),
		'Arr queue busy or incomplete'
	);
	if (s.protect) await preflight(a.id, s, await roots(), now);
	writable(a.id, s);
	ensure(!limit(a.id, now, s), 'Budget or lock changed');
	const log = history(a.id, now, 'replacement', 'pending', offer.title, {
		payload: JSON.stringify(offer)
	});
	try {
		await c.post('/api/v3/release', { guid: release.guid, indexerId: release.indexerId });
		finish(log, 'submitted', offer.title);
		return true;
	} catch {
		finish(log, 'uncertain', 'Check Arr queue and history. No automatic retry.');
		throw new Problem('Grab outcome uncertain. Check Arr before releasing the slot.');
	}
}
export function confirmImports(id: number, lib: Library) {
	for (const e of active(id)) {
		const offer: Offer = JSON.parse(e.payload!);
		const t = lib.items.find((x) => x.id === e.item);
		if (!t) continue;
		const files = offer.files.map((v) =>
			t.files.find((f) => v.identity === f.identity && v.file !== f.file)
		);
		if (files.some((f) => !f || !f.size)) continue;
		const bytes = files.reduce((n, f) => n + f!.size, 0);
		const difference = offer.before - bytes;
		const matched = files.every((f) => f?.scene?.toLowerCase() === offer.title.toLowerCase());
		finish(
			e.id,
			matched ? 'confirmed' : 'unattributed',
			matched ? offer.title : 'New file observed. Release identity unconfirmed.',
			matched ? difference : undefined
		);
	}
}
export async function automate(a: ArrInstance, c: Arr, s: Settings, lib: Library) {
	const pool = lib.items
		.filter((t) => t.files.length && t.facts.monitored === true && !excluded(t, s))
		.sort((a, b) => Number(b.facts.sizeGB) - Number(a.facts.sizeGB));
	if (!pool.length) return 0;
	const offset = state<number>(a.id, 'cursor', 0);
	for (let i = 0; i < pool.length; i++) {
		const index = (offset + i) % pool.length,
			t = pool[index];
		if (
			active(a.id).length >= s.concurrent ||
			budget(a.id, 'replacement') >= s.daily ||
			budget(a.id, 'search') >= s.searches
		)
			break;
		put(a.id, 'cursor', index + 1);
		if (limit(a.id, t, s)) continue;
		const season =
			t.files[0].kind === 'movie'
				? undefined
				: t.files.slice().sort((x, y) => y.size - x.size)[0].episodes[0]?.seasonNumber;
		await delay(500);
		return (await replace(a, c, s, t.id, season)) ? 1 : 0;
	}
	return 0;
}
