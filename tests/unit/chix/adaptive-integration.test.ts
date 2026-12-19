import { assert, assertEquals, assertRejects } from '@std/assert';
import { temp, movie, profile, instance, s } from './fixture.ts';
import {
	adaptiveSettings,
	saveAdaptive,
	adaptivePreview,
	adaptiveApplied
} from '$lib/server/chix/adaptive.ts';
import { fromArr } from '$lib/server/chix/adaptive-metadata.ts';
import { baseline } from '$shared/chix/adaptive-config.ts';
import { preview, assign } from '$lib/server/chix/profiles.ts';
import { put, state } from '$lib/server/chix/store.ts';
import type { Arr } from '$lib/server/chix/library.ts';
import type { Confirmation } from '$shared/chix/adaptive.ts';
const lib = () => ({
	time: Date.now(),
	profiles: [profile, { ...profile, id: 2 }],
	items: [
		{
			...structuredClone(movie),
			adaptive: fromArr('movie', {
				genres: ['Comedy'],
				inCinemas: '2000-01-01',
				runtime: 120,
				ratings: { imdb: { value: 7.5, votes: 100000 } }
			})
		}
	]
});
Deno.test('adaptive preview performs no Arr writes and saved configuration survives reload', () =>
	temp(async () => {
		const c = baseline();
		c.enabled = true;
		c.mappings.movie_standard = 2;
		saveAdaptive(1, c, 0);
		assertEquals(adaptiveSettings(1).config, c);
		const rows = adaptivePreview(1, lib());
		assertEquals(rows[0].target, 'movie_standard');
		assertEquals(rows[0].blocked, 'Pending confirmation');
		assertEquals(state(1, 'adaptive:decisions', {}), {});
		adaptivePreview(1, lib(), c, undefined, true);
		const saved = state<Record<string, Confirmation>>(1, 'adaptive:decisions', {});
		assertEquals(saved[movie.external].target, 'movie_standard');
		const b = adaptiveSettings(1).config;
		b.maxTVGB = 250;
		saveAdaptive(1, b, 1);
		assertEquals(adaptiveSettings(1).config.maxTVGB, 250);
		assertEquals(b.version, 1);
		await assertRejects(async () => saveAdaptive(1, c, 1));
	})
);
Deno.test('adaptive applies only confirmed mapped choices using existing Arr profile path', () =>
	temp(async () => {
		const c = baseline();
		c.enabled = true;
		c.automatic = true;
		c.upgradeDays = 0;
		c.downgradeDays = 0;
		c.mappings.movie_standard = 2;
		saveAdaptive(1, c, 0);
		adaptivePreview(1, lib(), c, undefined, true);
		let current = 1;
		const writes: string[] = [];
		const client = {
			get: () => ({ qualityProfileId: current, tmdbId: 20 }),
			put: (path: string, body: { qualityProfileId: number }) => {
				writes.push(path);
				current = body.qualityProfileId;
			}
		} as unknown as Arr;
		const settings = { ...s, cooldownHours: 0 };
		const choices = preview(1, lib(), settings);
		assertEquals(choices[0].blocked, '');
		await assign(instance, client, settings, lib(), choices);
		assertEquals(writes, ['/api/v3/movie/editor']);
		assertEquals(
			state<Record<string, Confirmation>>(1, 'adaptive:decisions', {})[movie.external].current,
			2
		);
		const externallyChanged = lib();
		externallyChanged.items[0].current = 3;
		assert(adaptivePreview(1, externallyChanged)[0].blocked.includes('External'));
	})
);
Deno.test('Sonarr generic ratings are never assumed to be IMDb, empty keywords are valid', () => {
	const m = fromArr('tv', { ratings: { value: 9, votes: 100000 }, genres: ['Drama'] });
	assertEquals(m.imdb, undefined);
	assertEquals(m.tmdb, undefined);
});

Deno.test(
	'a newly invalid IMDb vote count pauses instead of downgrading through another source',
	() =>
		temp(async () => {
			const c = baseline();
			c.enabled = true;
			c.mappings.movie_standard = 2;
			saveAdaptive(1, c, 0);
			adaptivePreview(1, lib(), c, undefined, true);
			const broken = lib();
			broken.items[0].adaptive.imdb = { value: 7.5, votes: 0, scale: 10 };
			broken.items[0].adaptive.tmdb = { value: 3, votes: 200, scale: 10 };
			const row = adaptivePreview(
				1,
				broken,
				c,
				new Map([[movie.id, broken.items[0].adaptive]]),
				true
			)[0];
			assertEquals(row.blocked, 'Insufficient metadata; confirmation paused');
		})
);
Deno.test('adaptive locks persist across config edits and metadata loss holds profile', () =>
	temp(async () => {
		const c = baseline();
		c.enabled = true;
		c.mappings.movie_standard = 2;
		c.locks[movie.external] = 'movie_standard';
		saveAdaptive(1, c, 0);
		adaptivePreview(1, lib(), c, undefined, true);
		assertEquals(adaptivePreview(1, lib())[0].blocked, 'Manual profile lock');
		c.maxTVGB = 250;
		saveAdaptive(1, c, 1);
		assertEquals(adaptiveSettings(1).config.locks[movie.external], 'movie_standard');
		delete c.locks[movie.external];
		saveAdaptive(1, c, 2);
		const broken = lib();
		broken.items[0].adaptive.genres = undefined;
		const rows = adaptivePreview(
			1,
			broken,
			c,
			new Map([[movie.id, broken.items[0].adaptive]]),
			true
		);
		assertEquals(rows[0].blocked, 'Insufficient metadata; confirmation paused');
	})
);
