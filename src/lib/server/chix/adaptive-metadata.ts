import {
	validRating,
	type Metadata,
	type Config,
	type Episode,
	type Rating
} from '$shared/chix/adaptive.ts';
import { baseline } from '$shared/chix/adaptive-config.ts';
import type { Title } from './library.ts';
import { cache, cached, state, put, settings, ensure } from './store.ts';
import { tmdbSettingsQueries } from '$db/queries/tmdbSettings.ts';
type Raw = Record<string, unknown>;
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const string = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const object = (v: unknown): Raw =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {};
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(object) : []);
const strings = (v: unknown) =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
const rating = (v: unknown): Rating | undefined => {
	const r = object(v);
	const value = number(r.value),
		votes = number(r.votes);
	return value != null && votes != null ? { value, votes, scale: 10 } : undefined;
};
const genreSeed = baseline().genres;
export function fromArr(kind: 'movie' | 'tv', raw: unknown, episodes: unknown[] = []): Metadata {
	const r = object(raw),
		ratings = object(r.ratings);
	const genres = strings(r.genres)?.map((name) =>
		Number(
			Object.keys(genreSeed[kind]).find(
				(id) => genreSeed[kind][id].name.toLowerCase() === name.toLowerCase()
			) ?? -1
		)
	);
	const language = string(object(r.originalLanguage).name);
	return {
		kind,
		tmdbId: number(r.tmdbId),
		tvdbId: number(r.tvdbId),
		imdbId: string(r.imdbId),
		genres,
		language: language === 'Swedish' ? 'sv' : language?.length === 2 ? language : undefined,
		imdb: rating(ratings.imdb),
		tmdb: rating(ratings.tmdb),
		original: string(r.inCinemas),
		digital: string(r.digitalRelease),
		physical: string(r.physicalRelease),
		first: string(r.firstAired),
		status: string(r.status),
		runtime: number(r.runtime),
		episodes:
			kind === 'tv'
				? episodes.map((raw) => {
						const e = object(raw);
						return {
							season: number(e.seasonNumber) ?? 0,
							number: number(e.episodeNumber) ?? 0,
							runtime: number(e.runtime),
							aired: string(e.airDateUtc) ?? string(e.airDate)
						};
					})
				: undefined,
		source: { default: kind === 'movie' ? 'Radarr' : 'Sonarr' }
	};
}
export function fromTitle(t: Title): Metadata {
	return {
		...(t.adaptive ?? fromArr(t.external.startsWith('tmdb:') ? 'movie' : 'tv', {})),
		currentGB: typeof t.facts.sizeGB === 'number' ? t.facts.sizeGB : undefined
	};
}
// Dedicated transport never logs URLs/headers. One request at a time; honor 429
// by persisting the retry deadline instead of holding a worker for minutes.
export async function requestTmdb(instance: number, path: string): Promise<Raw> {
	const token = settings(instance).secrets.tmdb || tmdbSettingsQueries.get()?.api_key;
	ensure(token, 'Configure a TMDb API token in Automation settings.');
	ensure(state(instance, 'adaptive:retry', 0) <= Date.now(), 'TMDb backoff active. Retry later.');
	for (let attempt = 0; attempt < 3; attempt++) {
		await new Promise((r) => setTimeout(r, 250 * Math.pow(2, attempt)));
		const url = new URL('https://api.themoviedb.org/3' + path);
		const headers: Record<string, string> = {};
		if (/^[a-f0-9]{32}$/i.test(token)) url.searchParams.set('api_key', token);
		else headers.Authorization = 'Bearer ' + token;
		let response: Response;
		try {
			response = await fetch(url, {
				headers,
				redirect: 'error',
				signal: AbortSignal.timeout(20000)
			});
		} catch {
			put(instance, 'adaptive:retry', Date.now() + 60000);
			throw new Error('TMDb unavailable');
		}
		if (response.status === 429) {
			const header = response.headers.get('retry-after');
			const seconds = Number(header);
			const until =
				header && Number.isFinite(Date.parse(header))
					? Date.parse(header)
					: Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
			put(instance, 'adaptive:retry', Math.max(Date.now() + 1000, until));
			throw new Error('TMDb rate limited');
		}
		if (response.ok) return object(await response.json());
		if (response.status < 500) break;
	}
	put(instance, 'adaptive:retry', Date.now() + 60000);
	throw new Error('TMDb unavailable');
}
export async function verifyCatalog(instance: number, c: Config) {
	for (const kind of ['movie', 'tv'] as const) {
		const r = await requestTmdb(instance, `/genre/${kind}/list?language=en`);
		put(instance, `adaptive:genres:${kind}`, { time: Date.now(), genres: r.genres });
		for (const g of list(r.genres)) {
			const id = number(g.id);
			if (!id) continue;
			if (!c.genres[kind][id]) continue; // Unknown IDs remain reviewable, never Low.
			ensure(
				c.genres[kind][id].name.toLowerCase() === string(g.name)?.toLowerCase(),
				'Genre catalog differs from TMDb. Review configuration.'
			);
		}
	}
	// Resumable batches. Verified IDs persist separately from editable configuration.
	let remaining = 20;
	for (const k of c.keywords) {
		const existing = state<{ id: number; verified: string } | null>(
			instance,
			'adaptive:keyword:' + k.name,
			null
		);
		if (existing) {
			Object.assign(k, existing);
			continue;
		}
		if (cached(instance, 'adaptive:keyword-unresolved:' + k.name, 1440)) continue;
		if (remaining-- <= 0) continue;
		const r = await requestTmdb(instance, '/search/keyword?query=' + encodeURIComponent(k.name));
		const matches = list(r.results).filter(
			(v) => string(v.name)?.toLowerCase() === k.name.toLowerCase()
		);
		if (matches.length === 1 && number(matches[0].id)) {
			const verified = { id: number(matches[0].id)!, verified: new Date().toISOString() };
			Object.assign(k, verified);
			put(instance, 'adaptive:keyword:' + k.name, verified);
		} else cache(instance, 'adaptive:keyword-unresolved:' + k.name, true);
	}
	return c;
}
async function load(
	instance: number,
	t: Title,
	m: Metadata,
	c: Config,
	force: boolean,
	request: (path: string) => Promise<Raw>
): Promise<Metadata> {
	let id = m.tmdbId;
	if (!id) {
		const external = m.tvdbId ?? m.imdbId;
		ensure(external, 'Missing external ID');
		let result = cached<Raw>(instance, 'adaptive:find:' + external, 5256000);
		if (!result) {
			result = await request(
				`/find/${external}?external_source=${m.tvdbId ? 'tvdb_id' : 'imdb_id'}`
			);
			cache(instance, 'adaptive:find:' + external, result);
		}
		const found = list(result[m.kind === 'tv' ? 'tv_results' : 'movie_results']);
		ensure(found.length === 1, 'Ambiguous TMDb identity');
		id = number(found[0].id);
	}
	ensure(id, 'Missing TMDb ID');
	const root = `/${m.kind}/${id}`;
	const key = 'adaptive:tmdb:' + t.external;
	const old = cached<Metadata>(instance, key, 5256000);
	const fresh = async (suffix: string, days: number) => {
		const k = key + suffix;
		let value = cached<Raw>(instance, k, force ? 1 : days * 1440);
		if (!value) {
			value = await request(root + suffix);
			cache(instance, k, value);
		}
		return value;
	};
	const recent = !m.original || Date.now() - Date.parse(m.original) < 365 * 86400000;
	const active = !['ended', 'canceled'].includes(m.status?.toLowerCase() ?? '');
	const details = await fresh(
		'',
		m.kind === 'tv'
			? active
				? c.cacheDays.activeTV
				: c.cacheDays.endedTV
			: recent
				? c.cacheDays.newRatings
				: c.cacheDays.establishedRatings
	);
	const keywords = await fresh('/keywords', c.cacheDays.keywords);
	const result: Metadata = {
		...m,
		tmdbId: id,
		genres: list(details.genres)
			.map((g) => number(g.id))
			.filter((n): n is number => !!n),
		keywords: list(keywords.keywords ?? keywords.results)
			.map((k) => number(k.id))
			.filter((n): n is number => !!n),
		language: string(details.original_language) ?? m.language,
		countries:
			strings(details.origin_country) ??
			list(details.production_countries)
				.map((x) => string(x.iso_3166_1))
				.filter((s): s is string => !!s),
		tmdb: validRating(m.tmdb)
			? m.tmdb
			: {
					value: number(details.vote_average) ?? 0,
					votes: number(details.vote_count) ?? 0,
					scale: 10
				},
		runtime: m.runtime ?? number(details.runtime),
		status: string(details.status) ?? m.status,
		source: { ...m.source, tmdb: 'TMDb verified identity' }
	};
	if (m.kind === 'movie') {
		const dates = await fresh(
			'/release_dates',
			recent ? c.cacheDays.newRelease : c.cacheDays.establishedRelease
		);
		const all = list(dates.results).flatMap((r) => list(r.release_dates));
		const first = (type: number) =>
			all
				.filter((r) => r.type === type)
				.map((r) => string(r.release_date))
				.filter((s): s is string => !!s && Number.isFinite(Date.parse(s)))
				.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
		result.original = string(details.release_date) ?? m.original;
		result.digital = first(4) ?? m.digital;
		result.physical = first(5) ?? m.physical;
	} else {
		result.first = string(details.first_air_date) ?? m.first;
		result.runtime = m.runtime ?? medianRuntime(details.episode_run_time);
		const eps: Episode[] = [];
		const seasons = list(details.seasons).filter((s) => (number(s.season_number) ?? 0) > 0);
		for (const season of seasons) {
			const n = number(season.season_number)!;
			const data = await fresh('/season/' + n, active ? c.cacheDays.activeTV : c.cacheDays.endedTV);
			ensure(
				list(data.episodes).length >= (number(season.episode_count) ?? 0),
				'Incomplete season inventory'
			);
			for (const e of list(data.episodes))
				eps.push({
					season: n,
					number: number(e.episode_number) ?? 0,
					runtime: number(e.runtime),
					aired: string(e.air_date)
				});
		}
		const local = new Map((m.episodes ?? []).map((e) => [`${e.season}:${e.number}`, e]));
		const merged = new Map<string, Episode>(
			eps.map((e) => [
				`${e.season}:${e.number}`,
				{ ...e, runtime: local.get(`${e.season}:${e.number}`)?.runtime ?? e.runtime }
			])
		);
		for (const [key, e] of local) if (e.season > 0 && !merged.has(key)) merged.set(key, e);
		result.episodes = [...merged.values()];
		result.episodeCount = result.episodes.length;
		result.seasonCount = seasons.length;
	}
	// Successful but newly missing essential fields is not a downgrade signal.
	if (
		old &&
		((!result.genres?.length && old.genres?.length) ||
			(!result.tmdb?.votes && old.tmdb?.votes) ||
			(!result.language && old.language) ||
			(!result.countries?.length && old.countries?.length))
	)
		throw new Error('Metadata became incomplete');
	cache(instance, key, result);
	return result;
}
function medianRuntime(value: unknown) {
	const ns = Array.isArray(value)
		? value.filter((v): v is number => typeof v === 'number' && v > 0).sort((a, b) => a - b)
		: [];
	return ns.length ? ns[Math.floor(ns.length / 2)] : undefined;
}
export async function adaptiveMetadata(
	instance: number,
	items: Title[],
	c: Config,
	force = false,
	only?: number
) {
	let left = 200,
		requests = 50;
	const cursor = state(instance, 'adaptive:cursor', 0);
	let processed = 0;
	const request = async (path: string) => {
		ensure(requests-- > 0, 'Metadata batch limit reached');
		return await requestTmdb(instance, path);
	};
	const out = new Map<number, Metadata>();
	const hasToken = !!(settings(instance).secrets.tmdb || tmdbSettingsQueries.get()?.api_key);
	for (let i = 0; i < items.length; i++) {
		const t = items[(cursor + i) % items.length];
		const basic = fromTitle(t);
		const key = 'adaptive:tmdb:' + t.external;
		const stored =
			cached<Metadata>(instance, key, 5256000) ??
			state<Metadata | null>(instance, 'adaptive:metadata:' + t.external, null) ??
			undefined;
		let m: Metadata = {
			...basic,
			...stored,
			currentGB: basic.currentGB,
			imdb: basic.imdb ?? stored?.imdb
		};
		const recent = !m.original || Date.now() - Date.parse(m.original) < 365 * 86400000;
		const active = !['ended', 'canceled'].includes(m.status?.toLowerCase() ?? '');
		const ttl = Math.min(
			c.cacheDays.keywords,
			m.kind === 'tv'
				? active
					? c.cacheDays.activeTV
					: c.cacheDays.endedTV
				: recent
					? Math.min(c.cacheDays.newRatings, c.cacheDays.newRelease)
					: Math.min(c.cacheDays.establishedRatings, c.cacheDays.establishedRelease)
		);
		const due =
			(force && (!only || only === t.id)) || !cached(instance, key + ':checked', ttl * 1440);
		if (hasToken && due && left > 0 && requests > 0 && (!only || only === t.id)) {
			left--;
			put(instance, 'adaptive:cursor', (cursor + i + 1) % items.length);
			try {
				m = await load(instance, t, basic, c, force, request);
				cache(instance, key + ':checked', true);
			} catch {
				m = { ...m, error: 'TMDb unavailable or incomplete; keeping previous profile' };
			}
			processed++;
		} else if (hasToken && due) m.error = 'Metadata refresh pending';
		if (t.warnings.length) m.error = t.warnings.join('; ');
		if (validRating(stored?.imdb) && !validRating(basic.imdb))
			m.error = 'Previously available IMDb metadata is missing';
		out.set(t.id, m);
	}
	put(instance, 'adaptive:progress', {
		time: Date.now(),
		total: items.length,
		refreshed: processed,
		pending: [...out.values()].filter((m) => m.error).length
	});
	return out;
}
