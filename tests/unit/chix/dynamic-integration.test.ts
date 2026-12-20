import { assert, assertEquals, assertRejects } from '@std/assert';
import { temp, movie, profile, instance, s } from './fixture.ts';
import { fromArr, refreshTmdb, requestTmdb } from '$lib/server/chix/metadata.ts';
import { db } from '$db/db.ts';
import { runMigrations, loadMigrations } from '$db/migrations.ts';
import { schema } from '$lib/server/chix/schema.ts';
import { persistTiers, resolveTiers } from '$lib/server/chix/tiers.ts';
import { preview, assign, summary } from '$lib/server/chix/profiles.ts';
import { cached, put, save, settings, state } from '$lib/server/chix/store.ts';
import type { Arr, Library } from '$lib/server/chix/library.ts';
import { baselineRules } from '$shared/chix/baseline.ts';
import type { Confirmation } from '$shared/chix/classification.ts';
import type { Settings } from '$shared/chix/settings.ts';

const lib = (extra: Record<string, unknown> = {}): Library => ({
	time: Date.now(),
	profiles: [profile, { ...profile, id: 2, name: 'Standard' }],
	items: [
		{
			...structuredClone(movie),
			meta: fromArr('movie', {
				tmdbId: 20,
				genres: ['Comedy'],
				inCinemas: '2000-01-01',
				runtime: 120,
				ratings: { imdb: { value: 7.5, votes: 100000 } },
				...extra
			})
		}
	]
});
// Comedy, IMDb 7.5 with 100000 votes: Low visual, High audience, rule M10, Movie – Standard.
function baseline(): Settings {
	const c = structuredClone(s);
	c.rules = baselineRules('movie');
	c.classification.tiers.movie_compact.profile = 1;
	c.classification.tiers.movie_standard.profile = 2;
	return c;
}
const client = (writes: string[], start = 1) => {
	let current = start;
	return {
		get: () => ({ qualityProfileId: current, tmdbId: 20 }),
		put: (path: string, body: { qualityProfileId: number }) => {
			writes.push(path);
			current = body.qualityProfileId;
		}
	} as unknown as Arr;
};

Deno.test('baseline rules resolve tiers through the mapping and preview writes nothing', () =>
	temp(async () => {
		const c = baseline();
		const [row] = preview(1, lib(), c);
		assertEquals([row.rule, row.tier, row.target], ['M10', 'Movie – Standard', 2]);
		assertEquals([row.visual, row.audience, row.relevance], ['LOW', 'HIGH', 'ESTABLISHED']);
		assertEquals(row.direction, 'upgrade');
		assert(row.waiting.startsWith('Pending confirmation · 7 days'), row.waiting);
		assertEquals(row.blocked, '');
		assertEquals(row.estimatedGB, 3.6);
		assertEquals(state(1, 'stability:decisions', null), null, 'a draft preview stores no state');
		assertEquals(db.query('SELECT * FROM chix_history'), []);
		const totals = summary([row]);
		assertEquals([totals.upgrades, totals.pending, totals.unmapped], [1, 1, 0]);
		preview(1, lib(), c, true);
		const saved = state<Record<string, Confirmation>>(1, 'stability:decisions', {});
		assertEquals(saved[movie.external].target, 2);
		c.classification.tiers.movie_standard.profile = 0;
		const [unmapped] = preview(1, lib(), c);
		assert(unmapped.blocked.startsWith('Unmapped tier · map Movie – Standard'), unmapped.blocked);
		assertEquals(unmapped.target, 1);
		assertEquals(summary([unmapped]).unmapped, 1);
	})
);

Deno.test('automatic runs wait for confirmation while a selection in Preview applies', () =>
	temp(async () => {
		const c = { ...baseline(), cooldownHours: 0 };
		const writes: string[] = [];
		assertEquals(await assign(instance, client(writes), c, lib()), []);
		assertEquals(writes, []);
		const [row] = preview(1, lib(), c);
		await assign(instance, client(writes), c, lib(), [row]);
		assertEquals(writes, ['/api/v3/movie/editor']);
		const auto = { ...baseline(), cooldownHours: 0 };
		auto.classification.upgradeDays = 0;
		const later: string[] = [];
		db.execute('DELETE FROM chix_history');
		await assign(instance, client(later), auto, lib());
		assertEquals(later, ['/api/v3/movie/editor']);
	})
);

Deno.test('profile locks and Visual Class overrides survive saving and reset nothing else', () =>
	temp(async () => {
		const c = baseline();
		c.classification.locks[movie.external] = 1;
		const [locked] = preview(1, lib(), c);
		assertEquals([locked.target, locked.reason, locked.waiting], [1, 'Manual profile lock', '']);
		c.classification.overrides[movie.external] = 'HIGH';
		delete c.classification.locks[movie.external];
		const [overridden] = preview(1, lib(), c);
		assertEquals([overridden.visual, overridden.rule], ['HIGH', 'M04']);
		save(1, c, {}, 0, true);
		assertEquals(settings(1).config.classification.overrides[movie.external], 'HIGH');
		assertEquals(settings(1).config.rules.length, 14);
	})
);

Deno.test('missing metadata keeps the last valid data and never changes the profile', () =>
	temp(async () => {
		const c = baseline();
		preview(1, lib(), c, true);
		const broken = lib({
			ratings: { imdb: { value: 7.5, votes: 0 }, tmdb: { value: 3, votes: 200 } }
		});
		const [row] = preview(1, broken, c, true);
		assertEquals(row.audience, 'HIGH', 'previous valid IMDb pair is kept');
		assert(row.blocked.startsWith('Previously available IMDb rating is missing'), row.blocked);
		const genres = lib({ genres: [] });
		assert(preview(1, genres, c)[0].blocked.includes('genres'));
	})
);

Deno.test('Sonarr generic ratings are never IMDb and TVDb genres map without guessing', () => {
	const m = fromArr('tv', {
		ratings: { value: 9, votes: 100000 },
		genres: ['Drama', 'Action', 'Adventure', 'Sport']
	});
	assertEquals([m.imdb, m.tmdb], [undefined, undefined]);
	assertEquals(m.genres, [18, 10759]);
	assertEquals(m.unmapped, ['Sport']);
	assertEquals(fromArr('movie', { originalLanguage: { name: 'Swedish' } }).language, 'sv');
});

Deno.test('TMDB uses one appended request, caches it and keeps stale data when offline', () =>
	temp(async () => {
		db.execute(
			'INSERT INTO chix_settings VALUES(?,?,?,?)',
			1,
			JSON.stringify({ ...s, tmdb: true }),
			JSON.stringify({ tmdb: 'fixture-token' }),
			0
		);
		const originalFetch = globalThis.fetch;
		const paths: string[] = [];
		globalThis.fetch = (input) => {
			const url = new URL(String(input));
			paths.push(url.pathname + url.search);
			return Promise.resolve(
				new Response(
					JSON.stringify({
						genres: [
							{ id: 878, name: 'Science Fiction' },
							{ id: 28, name: 'Action' }
						],
						keywords: { keywords: [] },
						credits: { cast: [{ name: 'Example' }], crew: [] },
						release_dates: {
							results: [{ release_dates: [{ type: 4, release_date: '2000-03-01' }] }]
						},
						release_date: '2000-01-01',
						original_language: 'sv',
						origin_country: ['SE'],
						vote_average: 7.5,
						vote_count: 1000,
						runtime: 120
					}),
					{ headers: { 'content-type': 'application/json' } }
				)
			);
		};
		try {
			const c = baseline();
			const items = lib().items;
			await refreshTmdb(1, items, c.classification);
			assertEquals(paths.length, 1);
			assert(paths[0].startsWith('/3/movie/20?append_to_response=credits,keywords,release_dates'));
			assert(!paths[0].includes('fixture-token'), 'a v4 token is sent as a header');
			assertEquals(items[0].tmdb?.genres, [878, 28]);
			assertEquals(items[0].tmdb?.digital, '2000-03-01');
			assertEquals(items[0].facts.cast, ['Example']);
			const [row] = preview(1, { ...lib(), items }, c);
			assertEquals(row.visual, 'HIGH', 'TMDB genre IDs are used');
			await refreshTmdb(1, lib().items, c.classification);
			assertEquals(paths.length, 1, 'cached');
			db.execute(
				"UPDATE chix_cache SET time=? WHERE key LIKE 'tmdb:%'",
				Date.now() - 40 * 86400000
			);
			globalThis.fetch = () => Promise.reject(new Error('offline'));
			const offline = lib().items;
			await refreshTmdb(1, offline, c.classification);
			assertEquals(offline[0].tmdb?.genres, [878, 28], 'stale metadata stays in use');
			assertEquals(offline[0].warnings, []);
			// Saving settings keeps TMDB metadata.
			save(1, { ...s, tmdb: true }, {}, 0, true);
			assert(cached(1, 'tmdb:' + movie.external, 5256000));
		} finally {
			globalThis.fetch = originalFetch;
		}
	})
);

Deno.test('TMDB 429 persists the retry deadline and prevents an immediate retry', () =>
	temp(async () => {
		db.execute(
			'INSERT INTO chix_settings VALUES(?,?,?,?)',
			1,
			JSON.stringify(s),
			JSON.stringify({ tmdb: 'fixture-token' }),
			0
		);
		const originalFetch = globalThis.fetch;
		let calls = 0;
		globalThis.fetch = () => {
			calls++;
			return Promise.resolve(new Response('', { status: 429, headers: { 'Retry-After': '60' } }));
		};
		try {
			await assertRejects(() => requestTmdb(1, '/genre/movie/list'));
			assert(state(1, 'tmdbRetry', 0) > Date.now());
			await assertRejects(() => requestTmdb(1, '/genre/movie/list'));
			assertEquals(calls, 1);
		} finally {
			globalThis.fetch = originalFetch;
		}
	})
);

Deno.test('first load seeds the baseline once and carries over the earlier adaptive page', () =>
	temp(async () => {
		await runMigrations(loadMigrations());
		db.exec(schema);
		db.execute(
			"INSERT INTO arr_instances(name,type,url,api_key) VALUES('Movies','radarr','http://test.invalid','fixture')"
		);
		const id = db.queryFirst<{ id: number }>('SELECT id FROM arr_instances')!.id;
		put(id, 'adaptive:config', {
			revision: 3,
			config: {
				mappings: { movie_premium: 7 },
				overrides: { 'tmdb:5': 'HIGH' },
				locks: { 'tmdb:6': 'movie_premium' },
				keywords: [{ name: 'space opera', id: 161176, verified: '2026-12-18' }]
			}
		});
		const first = settings(id).config;
		assertEquals(first.rules.length, 14);
		assertEquals(first.rules[0].baseline, 'M02');
		assertEquals(first.classification.tiers.movie_premium.profile, 7);
		assertEquals(first.classification.overrides, { 'tmdb:5': 'HIGH' });
		assertEquals(first.classification.locks, { 'tmdb:6': 7 });
		assertEquals(first.classification.keywords.find((k) => k.name === 'space opera')?.id, 161176);
		const own = { ...first, rules: [] };
		save(id, own, {}, 0, true);
		assertEquals(settings(id).config.rules, [], 'saved rules are never overwritten');
	}, true)
);

Deno.test(
	'tiers default to database profiles by repository and exact name, never a substitute',
	() =>
		temp(async () => {
			await runMigrations(loadMigrations());
			db.exec(schema);
			const add = (name: string, url: string) => {
				db.execute(
					`INSERT INTO database_instances(uuid,name,repository_url,local_path,sync_strategy,auto_pull,enabled)
 VALUES(?,?,?,?,0,0,1)`,
					crypto.randomUUID(),
					name,
					url,
					'/tmp/' + name
				);
				return db.queryFirst<{ id: number }>(
					'SELECT id FROM database_instances WHERE name=?',
					name
				)!.id;
			};
			db.execute(
				"INSERT INTO arr_instances(name,type,url,api_key) VALUES('Movies','radarr','http://test.invalid','fixture')"
			);
			const id = db.queryFirst<{ id: number }>('SELECT id FROM arr_instances')!.id;
			const c = settings(id).config.classification;
			const arr = [
				{ id: 11, name: '1080p Efficient' },
				{ id: 12, name: '1080p Compact' },
				{ id: 13, name: 'Movies 2160p' }
			];
			let { status } = resolveTiers(id, c, arr);
			assert(status.movie_standard!.label.startsWith('Missing database · Dictionarry'));
			const dictionarry = add('My profiles', 'https://github.com/Dictionarry-Hub/database.git');
			({ status } = resolveTiers(id, c, arr));
			assertEquals(
				status.movie_standard!.state,
				'missing-profile',
				'linked but not selected for sync'
			);
			const select = (database: number, name: string) =>
				db.execute(
					'INSERT INTO arr_sync_quality_profiles(instance_id,database_id,profile_name) VALUES(?,?,?)',
					id,
					database,
					name
				);
			select(dictionarry, '1080p Efficient');
			select(dictionarry, '1080p Compact');
			// A same-named profile from another database is never used.
			const other = add('Other', 'https://github.com/someone/profiles');
			select(other, 'Movies 2160p');
			const result = resolveTiers(id, c, arr);
			assertEquals(result.resolved, { movie_standard: 11, movie_compact: 12 });
			assertEquals(result.status.movie_cinematic!.state, 'missing-database');
			assertEquals(result.status.movie_premium!.state, 'missing-profile');
			assert(persistTiers(id, arr));
			const saved = settings(id).config.classification;
			assertEquals(
				[saved.tiers.movie_standard.profile, saved.tiers.movie_compact.profile],
				[11, 12]
			);
			assertEquals(resolveTiers(id, saved, arr).status.movie_standard!.state, 'mapped');
			assert(!persistTiers(id, arr), 'stable once stored');
			// A user override wins over the default.
			saved.tiers.movie_compact.profile = 11;
			assertEquals(resolveTiers(id, saved, arr).status.movie_compact, {
				state: 'mapped',
				label: '1080p Efficient',
				profile: 11
			});
		}, true)
);
