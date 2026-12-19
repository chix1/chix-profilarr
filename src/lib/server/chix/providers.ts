import type { Facts } from '$shared/chix/rules.ts';
import type { Settings, Secrets } from '$shared/chix/settings.ts';
import { cache, cached, ensure } from './store.ts';
import { refreshTmdb } from './metadata.ts';
import { type Title, delay } from './library.ts';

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
export async function enrich(
	id: number,
	items: Title[],
	s: Settings,
	keys: Secrets,
	only?: number,
	force = false
) {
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
	if (s.tmdb) await refreshTmdb(id, items, s.classification, only, force);
}
