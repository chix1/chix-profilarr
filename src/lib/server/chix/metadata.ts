// Normalized metadata for Dynamic Profiles: Arr first, TMDb where Arr is missing or ambiguous.
import {
	classificationDefaults,
	type Classification,
	type Episode,
	type Kind,
	type Metadata,
	type Rating
} from '$shared/chix/classification.ts';
import type { Facts } from '$shared/chix/rules.ts';
import type { Title } from './library.ts';
import { cache, cached, ensure, put, settings, state } from './store.ts';
import { tmdbSettingsQueries } from '$db/queries/tmdbSettings.ts';

type Raw = Record<string, unknown>;
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const string = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const object = (v: unknown): Raw =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {};
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(object) : []);
const strings = (v: unknown) =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
const names = (v: unknown) =>
	list(v)
		.map((x) => string(x.name))
		.filter((x): x is string => !!x);
const rating = (v: unknown): Rating | undefined => {
	const r = object(v);
	const value = number(r.value),
		votes = number(r.votes);
	return value != null && votes != null ? { value, votes, scale: 10 } : undefined;
};
const seed = classificationDefaults().genres;
// Sonarr uses TVDb genre names. These map unambiguously onto TMDb TV genres;
// anything else stays unknown and is never treated as Low.
const tvdb: Record<string, number> = {
	action: 10759,
	adventure: 10759,
	'science fiction': 10765,
	'science-fiction': 10765,
	fantasy: 10765,
	war: 10768,
	politics: 10768,
	reality: 10764,
	'talk show': 10767,
	soap: 10766,
	news: 10763,
	children: 10762,
	kids: 10762,
	anime: 16
};
function genreIds(kind: Kind, values: string[] = []) {
	const ids: number[] = [],
		unmapped: string[] = [];
	for (const name of values) {
		const key = name.toLowerCase().trim();
		const id =
			Object.keys(seed[kind]).find((id) => seed[kind][id].name.toLowerCase() === key) ??
			(kind === 'tv' ? tvdb[key] : undefined);
		if (id != null) ids.push(Number(id));
		else unmapped.push(name);
	}
	return { ids: [...new Set(ids)], unmapped };
}
let languages: Map<string, string> | undefined;
/** English language name to ISO 639-1, from the runtime's own locale data. */
function languageCode(name?: string) {
	if (!name) return undefined;
	if (/^[a-z]{2}$/.test(name)) return name;
	if (!languages) {
		languages = new Map();
		const display = new Intl.DisplayNames(['en'], { type: 'language' });
		for (let a = 97; a < 123; a++)
			for (let b = 97; b < 123; b++) {
				const code = String.fromCharCode(a, b);
				const label = display.of(code);
				if (label && label !== code) languages.set(label.toLowerCase(), code);
			}
	}
	return languages.get(name.toLowerCase());
}
export function fromArr(kind: Kind, raw: unknown, episodes: unknown[] = []): Metadata {
	const r = object(raw),
		ratings = object(r.ratings);
	const genres = genreIds(kind, strings(r.genres));
	return {
		kind,
		tmdbId: number(r.tmdbId),
		tvdbId: number(r.tvdbId),
		imdbId: string(r.imdbId),
		genres: genres.ids,
		unmapped: genres.unmapped,
		language: languageCode(string(object(r.originalLanguage).name)),
		// Sonarr's generic rating is not IMDb. Only explicit source objects are used.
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
				: undefined
	};
}
/** Arr values win; TMDb fills gaps. TMDb genre and keyword IDs are exact and preferred. */
export function combine(arr: Metadata, tmdb?: Partial<Metadata>): Metadata {
	if (!tmdb) return arr;
	const m: Metadata = { ...tmdb, ...arr } as Metadata;
	for (const [k, v] of Object.entries(arr))
		if (v == null) (m as Record<string, unknown>)[k] = (tmdb as Record<string, unknown>)[k];
	if (tmdb.genres?.length) {
		m.genres = tmdb.genres;
		m.unmapped = [];
	}
	m.keywords = tmdb.keywords ?? arr.keywords;
	m.tmdbId = arr.tmdbId ?? tmdb.tmdbId;
	if (!m.countries?.length) m.countries = tmdb.countries;
	if (arr.kind === 'tv' && tmdb.episodes?.length) {
		const local = new Map((arr.episodes ?? []).map((e) => [`${e.season}:${e.number}`, e]));
		const merged = new Map<string, Episode>(
			tmdb.episodes.map((e) => {
				const key = `${e.season}:${e.number}`;
				const own = local.get(key);
				return [key, { ...e, runtime: own?.runtime || e.runtime, aired: own?.aired ?? e.aired }];
			})
		);
		for (const [key, e] of local) if (e.season > 0 && !merged.has(key)) merged.set(key, e);
		m.episodes = [...merged.values()];
		m.episodeCount = tmdb.episodeCount;
	}
	return m;
}

// Dedicated transport: never logs URLs, headers or keys. One request at a time.
// HTTP 429 persists the Retry-After deadline instead of holding a worker.
export async function requestTmdb(instance: number, path: string): Promise<Raw> {
	const token = settings(instance).secrets.tmdb || tmdbSettingsQueries.get()?.api_key;
	ensure(token, 'Configure a TMDB token in Dynamic Profiles settings.');
	ensure(state(instance, 'tmdbRetry', 0) <= Date.now(), 'TMDB backoff active. Retry later.');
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
			continue;
		}
		if (response.status === 429) {
			const header = response.headers.get('retry-after');
			const seconds = Number(header);
			const until =
				header && Number.isFinite(Date.parse(header))
					? Date.parse(header)
					: Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
			put(instance, 'tmdbRetry', Math.max(Date.now() + 1000, until));
			throw new Error('TMDB rate limited');
		}
		if (response.ok) return object(await response.json());
		await response.body?.cancel();
		if (response.status < 500) throw new Error('TMDB request rejected');
	}
	put(instance, 'tmdbRetry', Date.now() + 60000);
	throw new Error('TMDB unavailable');
}

export type Loaded = { facts: Facts; meta: Partial<Metadata> };
const LONG = 5256000; // ten years, in minutes
const active = (status?: string) =>
	!['ended', 'canceled', 'cancelled'].includes(status?.toLowerCase() ?? '');
/** Cache lifetime in days for one title, following the configured cache table. */
export function ttl(m: Metadata, c: Classification, now = Date.now()) {
	const recent = !m.original || now - Date.parse(m.original) < 365 * 86400000;
	return Math.min(
		c.cacheDays.keywords,
		c.cacheDays.genres,
		m.kind === 'tv'
			? active(m.status)
				? c.cacheDays.activeTV
				: c.cacheDays.endedTV
			: recent
				? Math.min(c.cacheDays.newRatings, c.cacheDays.newRelease)
				: Math.min(c.cacheDays.establishedRatings, c.cacheDays.establishedRelease)
	);
}
export async function loadTmdb(
	instance: number,
	t: Title,
	c: Classification,
	request: (path: string) => Promise<Raw>
): Promise<Loaded> {
	const base = t.meta ?? fromArr(t.external.startsWith('tvdb:') ? 'tv' : 'movie', {});
	const kind = base.kind;
	let id = base.tmdbId;
	if (!id) {
		const external = base.tvdbId ?? base.imdbId;
		ensure(external, 'Missing external ID');
		const key = 'tmdb-find:' + external;
		let found = cached<Raw>(instance, key, LONG);
		if (!found) {
			found = await request(
				`/find/${external}?external_source=${base.tvdbId ? 'tvdb_id' : 'imdb_id'}`
			);
			cache(instance, key, found);
		}
		const rows = list(found[kind === 'tv' ? 'tv_results' : 'movie_results']);
		ensure(rows.length === 1, 'Ambiguous TMDB identity');
		id = number(rows[0].id);
	}
	ensure(id, 'Missing TMDB ID');
	const d = await request(
		`/${kind}/${id}?append_to_response=credits,keywords${kind === 'movie' ? ',release_dates' : ''}`
	);
	const credits = object(d.credits);
	const keywords = object(d.keywords);
	const crew = list(credits.crew);
	const facts: Facts = {
		originalTitle: string(d.original_title) ?? string(d.original_name),
		tmdbRating: number(d.vote_average),
		tmdbVotes: number(d.vote_count),
		popularity: number(d.popularity),
		companies: names(d.production_companies),
		countries: names(d.production_countries),
		creators: names(d.created_by),
		cast: names(credits.cast),
		directors: names(crew.filter((x) => x.job === 'Director')),
		writers: names(crew.filter((x) => x.department === 'Writing')),
		keywords: names(keywords.keywords ?? keywords.results)
	};
	const votes = number(d.vote_count);
	const meta: Partial<Metadata> = {
		kind,
		tmdbId: id,
		genres: list(d.genres)
			.map((g) => number(g.id))
			.filter((n): n is number => !!n),
		keywords: list(keywords.keywords ?? keywords.results)
			.map((k) => number(k.id))
			.filter((n): n is number => !!n),
		language: string(d.original_language),
		countries:
			strings(d.origin_country)?.filter(Boolean) ??
			list(d.production_countries)
				.map((x) => string(x.iso_3166_1))
				.filter((s): s is string => !!s),
		tmdb:
			votes && number(d.vote_average) != null
				? { value: number(d.vote_average)!, votes, scale: 10 }
				: undefined,
		status: string(d.status),
		runtime: number(d.runtime)
	};
	if (kind === 'movie') {
		const all = list(object(d.release_dates).results).flatMap((r) => list(r.release_dates));
		const first = (type: number) =>
			all
				.filter((r) => r.type === type)
				.map((r) => string(r.release_date))
				.filter((s): s is string => !!s && Number.isFinite(Date.parse(s)))
				.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
		meta.original = string(d.release_date) ?? first(3);
		meta.digital = first(4);
		meta.physical = first(5);
	} else {
		meta.first = string(d.first_air_date);
		const runtimes = (Array.isArray(d.episode_run_time) ? d.episode_run_time : [])
			.filter((v): v is number => typeof v === 'number' && v > 0)
			.sort((a, b) => a - b);
		meta.runtime = runtimes[Math.floor(runtimes.length / 2)];
		const episodes: Episode[] = [];
		const seasons = list(d.seasons).filter((s) => (number(s.season_number) ?? 0) > 0);
		const days = active(meta.status) ? c.cacheDays.activeTV : c.cacheDays.endedTV;
		for (const season of seasons) {
			const n = number(season.season_number)!;
			const key = `tmdb-season:${t.external}:${n}`;
			let data = cached<Raw>(instance, key, days * 1440);
			if (!data) {
				data = await request(`/tv/${id}/season/${n}`);
				cache(instance, key, data);
			}
			ensure(
				list(data.episodes).length >= (number(season.episode_count) ?? 0),
				'Incomplete season inventory'
			);
			for (const e of list(data.episodes))
				episodes.push({
					season: n,
					number: number(e.episode_number) ?? 0,
					runtime: number(e.runtime),
					aired: string(e.air_date)
				});
		}
		meta.episodes = episodes;
		meta.episodeCount = episodes.length;
	}
	return { facts, meta };
}
function merge(t: Title, values: Facts, source: string) {
	for (const [k, v] of Object.entries(values)) {
		if (v != null && t.facts[k as keyof Facts] == null) {
			t.facts[k as keyof Facts] = v;
			t.source[k] = source;
		}
	}
}
const loaded = (v: unknown): v is Loaded =>
	!!v && typeof v === 'object' && 'facts' in v && 'meta' in v;
/**
 * Incremental TMDb refresh. Requests are sequential and bounded per batch; the
 * cursor rotates fairly across cache expiry and restarts. Expired data stays in
 * use until a refresh succeeds, so a failed request never removes metadata.
 */
export async function enrichTmdb(
	id: number,
	items: Title[],
	c: Classification,
	load?: (t: Title) => Promise<Loaded>,
	only?: number,
	force = false
) {
	let left = 50,
		fresh = 0;
	const start = state(id, 'tmdbCursor', 0);
	let retryAt = state(id, 'tmdbRetry', 0);
	for (let i = 0; i < items.length; i++) {
		const index = (start + i) % items.length;
		const t = items[index];
		const k = 'tmdb:' + t.external;
		const days = ttl(t.meta ?? fromArr('movie', {}), c);
		let value = cached<unknown>(id, k, days * 1440);
		if (!loaded(value) || (force && (!only || only === t.id))) value = undefined;
		if (
			!value &&
			load &&
			left > 0 &&
			(!only || only === t.id) &&
			retryAt <= Date.now() &&
			/^(tmdb|tvdb):[1-9]\d*$/.test(t.external)
		) {
			left--;
			if (!only) put(id, 'tmdbCursor', index + 1);
			try {
				value = await load(t);
				cache(id, k, value);
			} catch {
				retryAt = Math.max(state(id, 'tmdbRetry', 0), Date.now() + 60000);
				put(id, 'tmdbRetry', retryAt);
			}
		}
		if (value) fresh++;
		const stale = value ?? cached<unknown>(id, k, LONG);
		if (loaded(stale)) {
			merge(t, stale.facts, 'TMDB');
			t.tmdb = stale.meta;
		} else t.warnings.push('TMDB pending or unavailable');
	}
	if (!only)
		put(id, 'tmdbProgress', { time: Date.now(), total: items.length, pending: items.length - fresh });
}
export async function refreshTmdb(
	id: number,
	items: Title[],
	c: Classification,
	only?: number,
	force = false
) {
	const token = settings(id).secrets.tmdb || tmdbSettingsQueries.get()?.api_key;
	await enrichTmdb(
		id,
		items,
		c,
		token ? (t) => loadTmdb(id, t, c, (path) => requestTmdb(id, path)) : undefined,
		only,
		force
	);
}
/**
 * Verifies genre IDs against TMDb's official lists and resolves keywords by exact,
 * unique name. Unresolved keywords stay inactive. Never invents IDs.
 */
export async function verifyCatalog(instance: number, input: Classification) {
	const c = structuredClone(input);
	const report = { genres: [] as string[], resolved: 0, unresolved: [] as string[], pending: 0 };
	for (const kind of ['movie', 'tv'] as const) {
		const r = await requestTmdb(instance, `/genre/${kind}/list?language=en`);
		const official = new Map(list(r.genres).map((g) => [String(number(g.id)), string(g.name)]));
		for (const [gid, g] of Object.entries(c.genres[kind]))
			if (official.get(gid)?.toLowerCase() !== g.name.toLowerCase())
				report.genres.push(`${kind === 'tv' ? 'TV' : 'Movie'} ${gid} ${g.name}`);
		for (const [gid, name] of official)
			if (name && !c.genres[kind][gid])
				report.genres.push(`${kind === 'tv' ? 'TV' : 'Movie'} ${gid} ${name} missing`);
	}
	let budget = 150;
	for (const k of c.keywords) {
		if (k.id && k.verified) {
			report.resolved++;
			continue;
		}
		const known = state<{ id: number; verified: string } | null>(
			instance,
			'adaptive:keyword:' + k.name,
			null
		);
		if (known) {
			Object.assign(k, known);
			report.resolved++;
			continue;
		}
		if (cached(instance, 'tmdb-keyword-unresolved:' + k.name, 1440)) {
			report.unresolved.push(k.name);
			continue;
		}
		if (budget-- <= 0) {
			report.pending++;
			continue;
		}
		const r = await requestTmdb(instance, '/search/keyword?query=' + encodeURIComponent(k.name));
		const matches = list(r.results).filter(
			(v) => string(v.name)?.toLowerCase() === k.name.toLowerCase()
		);
		if (matches.length === 1 && number(matches[0].id)) {
			const verified = { id: number(matches[0].id)!, verified: new Date().toISOString() };
			Object.assign(k, verified);
			put(instance, 'adaptive:keyword:' + k.name, verified);
			report.resolved++;
		} else {
			cache(instance, 'tmdb-keyword-unresolved:' + k.name, true);
			report.unresolved.push(k.name);
		}
	}
	return { classification: c, report };
}
