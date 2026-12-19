import { assert, assertEquals, assertRejects } from '@std/assert';
import { evaluate, decide, type Group } from '$shared/chix/rules.ts';
import { validate } from '$shared/chix/settings.ts';
import { enrichTmdb } from '$lib/server/chix/metadata.ts';
import { classificationDefaults } from '$shared/chix/classification.ts';
import { preview, assign } from '$lib/server/chix/profiles.ts';
import { type Arr } from '$lib/server/chix/library.ts';
import { temp, instance, profile, movie, s } from './fixture.ts';
import { db } from '$db/db.ts';
import { runMigrations, loadMigrations } from '$db/migrations.ts';
import { settings, exclusive, put } from '$lib/server/chix/store.ts';
const when: Group = {
	join: 'AND',
	children: [
		{ field: 'genres', op: 'includes all', value: 'drama' },
		{
			join: 'OR',
			children: [
				{ field: 'sizeGB', op: 'greater than', value: '20' },
				{ join: 'NOT', children: [{ field: 'watched', op: 'equals', value: 'false' }] }
			]
		}
	]
};
const rule = { name: 'Large', priority: 2, target: 2, enabled: true, when };
const config = { ...s, rules: [rule] };
const lib = {
	time: 1,
	profiles: [profile, { ...profile, id: 2, name: 'Economy' }],
	items: [movie]
};
Deno.test('Nested rules use unknown under NOT and explicit availability', () => {
	assert(validate(config));
	assertEquals(evaluate(when, movie.facts), true);
	assertEquals(evaluate(when, { genres: ['drama'] }), null);
	assertEquals(evaluate({ field: 'plays', op: 'is unknown', value: '' }, { plays: 0 }), false);
	assertEquals(decide({ genres: ['Drama'] }, 1, [rule], 3).target, 1);
	assertEquals(
		evaluate(
			{ field: 'released', op: 'within last', unit: 'months', value: '1' },
			{ released: '2024-02-29' },
			Date.parse('2024-03-31')
		),
		true
	);
});
Deno.test('Priority, deterministic ties and exit hysteresis', () => {
	const next = { ...rule, target: 3 };
	assertEquals(decide(movie.facts, 1, [rule, next], 0).target, 2);
	assertEquals(decide(movie.facts, 1, [rule, { ...next, priority: 3 }], 0).target, 3);
	assertEquals(
		decide({ genres: ['Drama'], sizeGB: 10 }, 2, [{ ...rule, leave: when }], 1).target,
		2
	);
});
Deno.test(
	'Read-only preview, profile PUT, no redundant PUT, locks, pause, reversal and cooldown',
	() =>
		temp(async () => {
			const changes: number[] = [];
			const client = {
				get: () => ({ qualityProfileId: changes.at(-1) ?? 1, tmdbId: 20 }),
				put: (url: string, data: { movieIds: number[]; qualityProfileId: number }) => {
					assertEquals(url, '/api/v3/movie/editor');
					assertEquals(data.movieIds, [10]);
					changes.push(data.qualityProfileId);
				}
			} as unknown as Arr;
			const [choice] = preview(1, lib, config);
			assertEquals(choice.target, 2);
			assertEquals(db.query('SELECT * FROM chix_history'), []);
			assertEquals(preview(1, lib, { ...config, locked: [10] })[0].blocked, 'Manually locked');
			await assign(instance, client, config, lib, [choice]);
			await assign(instance, client, config, lib, [choice]);
			assertEquals(changes, [2]);
			const changed = { ...lib, items: [{ ...movie, current: 2 }] };
			const back = { ...s, fallback: 1 };
			assertEquals(preview(1, changed, back)[0].blocked, 'Minimum interval');
			db.execute('UPDATE chix_history SET time=time-?', 8 * 86400000);
			assertEquals(preview(1, changed, back)[0].blocked, 'Switch-back protection');
			assertEquals(changes, [2]);
			await assign(instance, client, back, changed, [preview(1, changed, back)[0]], true);
			assertEquals(changes, [2, 1]);
			put(0, 'paused', true);
			await assertRejects(() => assign(instance, client, config, lib));
			await exclusive(1, async () => {
				await assertRejects(() => exclusive(1, () => Promise.resolve()));
			});
		})
);
Deno.test('Migrate an existing v2.3.1 config twice without changing Arr settings', () =>
	temp(async () => {
		await runMigrations(loadMigrations());
		db.execute(
			"INSERT INTO arr_instances(name,type,url,api_key) VALUES('Local','sonarr','http://test.invalid','fixture')"
		);
		await runMigrations();
		await runMigrations();
		assertEquals(settings(1).config.enabled, false);
		assertEquals(db.queryFirst<{ name: string }>('SELECT name FROM arr_instances')?.name, 'Local');
	}, true)
);
Deno.test(
	'Provider request budget rotates after expiration and respects cache and backoff across restarts',
	() =>
		temp(async () => {
			const items = () =>
				Array.from({ length: 105 }, (_, i) => ({
					...structuredClone(movie),
					id: i + 1,
					external: 'tmdb:' + (i + 1)
				}));
			const calls: number[] = [];
			const c = classificationDefaults();
			const load = async (t: { id: number }) => {
				calls.push(t.id);
				return { facts: { cast: ['Example'], title: 'Ignore' }, meta: {} };
			};
			const first = items();
			await enrichTmdb(1, first, c, load);
			assertEquals(calls.length, 50);
			assertEquals(first[0].source.cast, 'TMDB');
			assertEquals(first[0].facts.title, movie.title);
			assertEquals(first[50].facts.cast, undefined);
			db.execute('UPDATE chix_cache SET time=0');
			db.close();
			await db.initialize();
			await enrichTmdb(1, items(), c, load);
			assertEquals(calls[50], 51);
			const third = items();
			await enrichTmdb(1, third, c, load);
			assertEquals(calls[100], 101);
			assertEquals(new Set(calls).size, 105);
			assertEquals(third[60].facts.cast, ['Example']);
			let failures = 0;
			const unavailable = async () => {
				failures++;
				throw new Error('unavailable');
			};
			await enrichTmdb(2, items(), c, unavailable);
			await enrichTmdb(2, items(), c, unavailable);
			assertEquals(failures, 1);
		})
);
Deno.test('Large synthetic library preview stays read only', () =>
	temp(async () => {
		const many = Array.from({ length: 25000 }, (_, i) => ({ ...movie, id: i + 1 }));
		const rows = preview(1, { ...lib, items: many }, config);
		assertEquals(rows.filter((r) => r.target === 2).length, 25000);
		assertEquals(db.query('SELECT * FROM chix_history'), []);
	})
);
