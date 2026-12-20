import { db } from '$db/db.ts';
import { arrInstancesQueries } from '$db/queries/arrInstances.ts';
import { budget, paused, settings, state, put, type Entry } from './store.ts';
import type { Library } from './library.ts';
import type { summary } from './profiles.ts';

export function stats(lib: Library) {
	const groups: Record<string, Map<string, number>> = {
		Profile: new Map(),
		Codec: new Map(),
		Resolution: new Map()
	};
	let bytes = 0,
		episodes = 0,
		unknown = 0;
	for (const t of lib.items) {
		if (t.facts.hasFile && !t.files.length) unknown++;
		for (const f of t.files) {
			if (!f.size) {
				unknown++;
				continue;
			}
			bytes += f.size;
			episodes += f.episodes.length;
			for (const [label, k] of [
				['Profile', t.facts.profile],
				['Codec', f.codec],
				['Resolution', f.resolution]
			]) {
				const key = String(k || 'Unknown'),
					g = groups[String(label)];
				g.set(key, (g.get(key) ?? 0) + f.size);
			}
		}
	}
	const breakdown = Object.entries(groups).map(([label, g]) => ({
		label,
		rows: Array.from(g.entries()).sort((a, b) => b[1] - a[1])
	}));
	const biggest = lib.items
		.filter((t) => t.files.length)
		.map((t) => ({
			title: t.title,
			bytes: t.files.reduce((n, f) => n + (f.size || 0), 0),
			id: t.id
		}))
		.sort((a, b) => b.bytes - a.bytes)
		.slice(0, 20);
	return { bytes, unknown, episodes, breakdown, biggest, time: lib.time };
}
export function summarize(id: number, lib: Library) {
	const result = stats(lib);
	put(id, 'storage', result);
	return result;
}
export function dashboard(id: number) {
	const { config, secrets, revision } = settings(id);
	const events = db.query<Omit<Entry, 'payload'>>(
		`SELECT id,item,title,kind,status,time,detail,previous,target,saved FROM chix_history WHERE instance=?
 ORDER BY (status IN ('pending','uncertain','submitted')) DESC,id DESC LIMIT 200`,
		id
	);
	const instances = arrInstancesQueries
		.getAll()
		.filter((x) => ['radarr', 'sonarr'].includes(x.type))
		.map((x) => {
			const info = state<ReturnType<typeof stats> | null>(x.id, 'storage', null);
			return { id: x.id, name: x.name, bytes: info?.bytes, time: info?.time };
		});
	return {
		config,
		revision,
		paused: paused(),
		hasTautulli: !!secrets.tautulli,
		hasTMDB: !!secrets.tmdb,
		events,
		instances,
		storage: state<ReturnType<typeof stats> | null>(id, 'storage', null),
		/** Last saved Dynamic Profiles evaluation. Estimates only, never actual file sizes. */
		estimate: state<(ReturnType<typeof summary> & { time: number }) | null>(
			id,
			'dynamic:summary',
			null
		),
		copies: state<{ name: string; time: number }[]>(id, 'dynamic:copies', []).map(
			({ name, time }) => ({ name, time })
		),
		tmdbProgress: state<{ time: number; total: number; pending: number } | null>(
			id,
			'tmdbProgress',
			null
		),
		lastEvaluation: state<number | null>(id, 'stability:lastEvaluation', null),
		changes: budget(id, 'profile')
	};
}
