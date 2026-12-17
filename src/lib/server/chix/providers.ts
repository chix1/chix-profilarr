import { TMDBClient } from '$utils/tmdb/client.ts';
import { tmdbSettingsQueries } from '$db/queries/tmdbSettings.ts';
import type { Facts } from '$shared/chix/rules.ts';
import type { Settings, Secrets } from '$shared/chix/settings.ts';
import { cache, cached, ensure, state, put } from './store.ts';
import { type Title, delay } from './library.ts';

type Named = { name: string };
interface Details {
	original_name?: string;
	original_title?: string;
	created_by?: Named[];
	vote_average?: number;
	vote_count?: number;
	popularity?: number;
	production_companies?: Named[];
	production_countries?: Named[];
	credits?: { cast?: Named[]; crew?: (Named & { job: string; department: string })[] };
	keywords?: { keywords?: Named[]; results?: Named[] };
}
const names = (rows?: Named[]) => rows?.map((r) => r.name);
async function tmdb(c: TMDBClient, t: Title): Promise<Facts> {
	let [type, id] = t.external.split(':');
	if (type === 'tvdb') {
		const data = await c.get<{ tv_results: { id: number }[] }>(
			`/find/${id}?external_source=tvdb_id`
		);
		ensure(data.tv_results?.length === 1, 'Ambiguous series ID');
		type = 'tv';
		id = String(data.tv_results[0].id);
		await delay(300);
	}
	ensure(['tmdb', 'tv'].includes(type) && /^\d+$/.test(id), 'External identifier missing');
	const d = await c.get<Details>(
		`/${type === 'tv' ? 'tv' : 'movie'}/${id}?append_to_response=credits,keywords`
	);
	return {
		originalTitle: d.original_title ?? d.original_name,
		tmdbRating: d.vote_average,
		tmdbVotes: d.vote_count,
		popularity: d.popularity,
		companies: names(d.production_companies),
		countries: names(d.production_countries),
		creators: names(d.created_by),
		cast: names(d.credits?.cast),
		directors: names(d.credits?.crew?.filter((x) => x.job === 'Director')),
		writers: names(d.credits?.crew?.filter((x) => x.department === 'Writing')),
		keywords: names(d.keywords?.results ?? d.keywords?.keywords)
	};
}
type View = {
	title: string;
	year: string;
	rating_key: string;
	play_count?: number;
	last_played?: number;
};
const key = (title: string, year: unknown) => title.trim().toLowerCase() + '|' + year;
async function views(s: Settings, secret: string) {
	const request = async (cmd: string) => {
		const response = await fetch(s.tautulliUrl.replace(/\/$/, '') + '/api/v2?cmd=' + cmd, {
			headers: { 'X-Api-Key': secret },
			redirect: 'error',
			signal: AbortSignal.timeout(15000)
		});
		ensure(response.ok, 'Tautulli unavailable');
		const { response: r } = await response.json();
		ensure(r.result === 'success', 'Tautulli unavailable');
		return r.data;
	};
	const rows: View[] = [];
	for (let i = 0; i < 200; i++) {
		const data = await request(
			`get_library_media_info&section_id=${s.tautulliSection}&start=${rows.length}&length=500`
		);
		rows.push(...data.data);
		if (rows.length >= data.recordsTotal || !data.data.length) break;
		await delay(300);
	}
	const active = await request('get_activity');
	const playing = new Set<string>(
		active.sessions.flatMap((v: Record<string, string>) => [v.rating_key, v.grandparent_rating_key])
	);
	const found = new Map<string, Facts | null>();
	for (const r of rows) {
		const k = key(r.title, r.year);
		found.set(
			k,
			found.has(k)
				? null
				: {
						plays: r.play_count ?? undefined,
						watched: r.play_count == null ? undefined : r.play_count > 0,
						lastWatched: r.last_played ? new Date(r.last_played * 1000).toISOString() : undefined,
						playing: playing.has(r.rating_key)
					}
		);
	}
	return Object.fromEntries(found);
}
function merge(t: Title, values: Facts, source: string) {
	for (const [k, v] of Object.entries(values)) {
		if (v != null && t.facts[k as keyof Facts] == null) {
			t.facts[k as keyof Facts] = v;
			t.source[k] = source;
		}
	}
}
export async function enrich(id: number, items: Title[], s: Settings, keys: Secrets) {
	if (s.tautulliUrl && keys.tautulli && s.tautulliSection) {
		try {
			let data = cached<Record<string, Facts | null>>(id, 'viewing', s.refresh);
			if (!data) {
				data = await views(s, keys.tautulli);
				cache(id, 'viewing', data);
			}
			const seen = new Set<string>(),
				dupes = new Set<string>();
			for (const t of items) {
				const k = key(t.title, t.facts.year);
				if (seen.has(k)) dupes.add(k);
				seen.add(k);
			}
			for (const t of items) {
				const k = key(t.title, t.facts.year);
				if (t.facts.year && data[k] && !dupes.has(k))
					merge(t, data[k]!, 'Tautulli · title and year');
			}
		} catch {
			for (const t of items) t.warnings.push('Viewing history unavailable');
		}
	}
	if (!s.tmdb) return;
	const token = keys.tmdb || tmdbSettingsQueries.get()?.api_key;
	const client = token ? new TMDBClient(token) : undefined;
	try {
		await enrichTmdb(
			id,
			items,
			s.refresh,
			client
				? async (t) => {
						await delay(300);
						return await tmdb(client, t);
					}
				: undefined
		);
	} finally {
		client?.close();
	}
}

// Rotate the request budget even when the previous batch's cache expired
// between jobs. Preserve the order used for profile approvals.
export async function enrichTmdb(
	id: number,
	items: Title[],
	refresh: number,
	load?: (t: Title) => Promise<Facts>
) {
	let left = 50;
	const start = state(id, 'tmdbCursor', 0);
	let retryAt = state(id, 'tmdbRetry', 0);
	for (let i = 0; i < items.length; i++) {
		const index = (start + i) % items.length;
		const t = items[index];
		const k = 'tmdb:' + t.external;
		let value = cached<Facts>(id, k, refresh);
		if (
			!value &&
			load &&
			left > 0 &&
			retryAt <= Date.now() &&
			/^(tmdb|tvdb):[1-9]\d*$/.test(t.external)
		) {
			left--;
			put(id, 'tmdbCursor', index + 1);
			try {
				value = await load(t);
				cache(id, k, value);
			} catch {
				retryAt = Date.now() + 60000;
				put(id, 'tmdbRetry', retryAt);
			}
		}
		if (value) merge(t, value, 'TMDB');
		else t.warnings.push('TMDB pending or unavailable');
	}
}
