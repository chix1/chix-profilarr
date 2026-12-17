import { db } from '$db/db.ts';
import { config } from '$config';
import { schema } from '$lib/server/chix/schema.ts';
import type { ArrInstance } from '$db/queries/arrInstances.ts';
import { defaults } from '$shared/chix/settings.ts';
import { normalize, type Profile } from '$lib/server/chix/library.ts';
export const instance = { id: 1, type: 'radarr', name: 'Movies', enabled: 1 } as ArrInstance;
export const s = { ...defaults, enabled: true };
export const profile: Profile = {
	id: 1,
	name: 'HD',
	formatItems: [],
	minFormatScore: 0,
	cutoffFormatScore: 5000,
	upgradeAllowed: true,
	cutoff: 12,
	items: [
		{
			id: 12,
			allowed: true,
			items: [{ quality: { id: 5, name: 'HD' } }, { quality: { id: 6, name: 'BluRay' } }]
		}
	]
};
export const movie = normalize(
	instance,
	{
		title: 'Mock',
		id: 10,
		qualityProfileId: 1,
		hasFile: true,
		tmdbId: 20,
		monitored: true,
		runtime: 120,
		genres: ['Drama'],
		tags: []
	},
	profile,
	new Map(),
	[
		{
			id: 30,
			movieId: 10,
			size: 28e9,
			path: '/data/media/Movie.mkv',
			quality: { quality: { id: 5, name: 'HD' } },
			customFormats: [],
			customFormatScore: 0
		}
	]
);
export async function temp(fn: (dir: string) => Promise<void>, empty = false) {
	const dir = await Deno.makeTempDir();
	config.setBasePath(dir);
	try {
		await db.initialize();
		if (!empty) db.exec(schema);
		await fn(dir);
	} finally {
		db.close();
		await Deno.remove(dir, { recursive: true });
	}
}
