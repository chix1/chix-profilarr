import { assert, assertEquals, assertRejects } from '@std/assert';
import {
	decisionClosed,
	decisionDue,
	maxReplacementGB,
	pickRelease,
	worthSearching,
	year
} from '$shared/chix/control.ts';
import {
	check,
	controller,
	duringWindow,
	newTitles,
	remember,
	searchMissing
} from '$lib/server/chix/control.ts';
import { nextMissing } from '$shared/chix/control.ts';
import { preview } from '$lib/server/chix/profiles.ts';
import { budget, history, put, state } from '$lib/server/chix/store.ts';
import { RadarrClient } from '$arr/clients/radarr.ts';
import { SonarrClient } from '$arr/clients/sonarr.ts';
import { validate } from '$shared/chix/settings.ts';
import { db } from '$db/db.ts';
import { instance, movie, profile, s, temp } from './fixture.ts';

const limits = { savePercent: 25, saveGB: 2 };
const secrets = { tmdb: '', tautulli: '' };
type Call = [string, string, Record<string, unknown> | undefined];
async function arr(
	handler: (method: string, path: string, body?: Record<string, unknown>, url?: URL) => unknown,
	run: (url: string, calls: Call[]) => Promise<void>
) {
	const calls: Call[] = [];
	const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
		const url = new URL(req.url);
		const path = url.pathname.replace('/api/v3/', '');
		const body = req.method === 'GET' ? undefined : await req.json();
		if (req.method !== 'GET') calls.push([req.method, path, body]);
		const out = handler(req.method, path, body, url);
		return out instanceof Response ? out : Response.json(out ?? []);
	});
	try {
		await run('http://127.0.0.1:' + server.addr.port, calls);
	} finally {
		await server.shutdown();
	}
}

Deno.test('only Cinematic movies may grow, everything else must save enough', () => {
	const grow = { ...limits, growCinematic: true };
	assertEquals(maxReplacementGB(40, limits, 'movie_compact'), 30);
	assertEquals(maxReplacementGB(4, limits, 'movie_compact'), 2);
	assertEquals(maxReplacementGB(40, limits), 30);
	assertEquals(maxReplacementGB(40, limits, 'movie_cinematic'), 30);
	assertEquals(maxReplacementGB(4, grow, 'movie_cinematic'), Infinity);
	for (const tier of ['movie_premium', 'movie_compact', 'tv_cinematic'] as const)
		assertEquals(maxReplacementGB(10, grow, tier), 7.5);
	assert(worthSearching(40, 2, 1.2, limits, 'movie_compact'));
	assert(!worthSearching(3, 2, 1.2, limits, 'movie_compact'));
	assert(!worthSearching(50, 60, 0.8, { savePercent: 25, saveGB: 10 }, 'tv_compact'));
});

Deno.test('a replacement passes every rule or the file stays', () => {
	const choice = { limit: 8, max: 5, score: 100, resolution: 1080, minSeeders: 10 };
	const quality = (resolution: number) => ({ quality: { resolution } });
	const release = (id: string, gb: number, more = {}) => ({
		id,
		title: id,
		size: gb * 1e9,
		approved: true,
		rejected: false,
		customFormatScore: 200,
		seeders: 10,
		quality: quality(1080),
		...more
	});
	const refused = (reason: string, score = 100) => ({
		approved: false,
		rejected: true,
		customFormatScore: score,
		rejections: [reason]
	});
	const same = 'Existing file on disk has a equal or higher Custom Format score: 100';
	const pick = (list: ReturnType<typeof release>[], more = {}) =>
		pickRelease(list, { ...choice, ...more })?.id;
	assertEquals(
		pick([release('second', 3, { releaseWeight: 2 }), release('best', 4, { releaseWeight: 1 })]),
		'best',
		"Arr's own ranking"
	);
	assertEquals(pick([release('same score', 3, refused(same))]), 'same score');
	const never = {
		'above max': release('a', 5.1),
		'saves too little': release('a', 4.9),
		'few seeders': release('a', 3, { seeders: 9 }),
		'unknown seeders': release('a', 3, { seeders: null }),
		'below 1080p': release('a', 3, { quality: quality(720) }),
		'not the film': release('RiffTrax - Movie 2160p', 3),
		'lower score': release('a', 3, refused(same, 99)),
		'over the size limit in Arr': release('a', 3, refused('5.0 GB is larger than maximum allowed')),
		banned: release('a', 3, refused('Custom Formats LQ have score -5 below minimum 0', 200)),
		waiting: release('a', 3, { temporarilyRejected: true })
	};
	for (const [why, r] of Object.entries(never))
		assertEquals(pick([r], why === 'saves too little' ? { limit: 4 } : {}), undefined, why);
	assertEquals(pick([never['below 1080p']], { resolution: 480 }), 'a');
	assertEquals(pick([release('usenet', 3, { seeders: null, protocol: 'usenet' })]), 'usenet');
	assertEquals(
		pick([release('b', 3, refused(same))], { blocked: new Set(['b']) }),
		undefined,
		'blocklisted'
	);
	assertEquals(
		pick([release('a', 3, refused(same))], { limit: Infinity }),
		undefined,
		'growing needs a better release'
	);
});

Deno.test('new settings are validated', () => {
	assert(validate(s));
	for (const bad of [
		{ newMinutes: 0 },
		{ savePercent: 100 },
		{ maxReplace: 0.5 },
		{ maxTries: 0 },
		{ retryDays: 0 }
	])
		assert(!validate({ ...s, ...bad }));
});

Deno.test('a decision is locked, reviewed once a year after the premiere, then final', () =>
	temp(async () => {
		const now = Date.now();
		assertEquals(decisionDue('1999-01-01', now), 0);
		assert(decisionDue(new Date(now).toISOString(), now) > now);
		const options = { ...s, fallback: 2, lockDecisions: true };
		const title = structuredClone(movie);
		title.facts.released = new Date(now - 30 * 86400000).toISOString();
		const lib = {
			time: 1,
			profiles: [profile, { ...profile, id: 2, name: 'Economy' }],
			items: [title]
		};
		const row = () => preview(1, lib, options)[0];
		const settled = { ...row(), current: 1, target: 1, decided: true };
		assertEquals(row().blocked, '');
		// Titles held on missing metadata are never locked in.
		remember(1, [{ ...settled, decided: false }], now);
		remember(1, [{ ...settled, error: 'pending' }], now);
		assertEquals(state(1, 'control:decisions', null), null);
		remember(1, [settled], now);
		assertEquals(row().blocked, 'Decision locked until one year after premiere');
		type D = Record<string, { target: number; time: number; due: number }>;
		const saved = state<D>(1, 'control:decisions', {});
		saved[title.external].due = now - 1;
		put(1, 'control:decisions', saved);
		assertEquals(row().blocked, '');
		remember(1, [settled], now);
		assertEquals(row().blocked, 'Decision locked');
		assert(decisionClosed(state<D>(1, 'control:decisions', {})[title.external], now + 9 * year));
		await Promise.resolve();
	})
);

Deno.test('protection unmonitors only movies with a file', () =>
	temp(async () => {
		const movies = [
			{ id: 1, title: 'A', hasFile: true, monitored: true },
			{ id: 2, title: 'B', hasFile: false, monitored: true },
			{ id: 3, title: 'C', hasFile: true, monitored: false }
		];
		await arr(
			(method, path) => {
				if (method === 'GET' && path === 'movie') return movies;
				movies[0].monitored = false;
			},
			async (url, calls) => {
				const client = new RadarrClient(url, 'fixture', { retries: 0 });
				const options = { ...s, enabled: false, guardFiles: true };
				await check(instance, client, options, secrets);
				await check(instance, client, options, secrets);
				assertEquals(calls, [['PUT', 'movie/editor', { movieIds: [1], monitored: false }]]);
				client.close();
			}
		);
	})
);

Deno.test('one series is opened for its search and always closed again', () =>
	temp(async () => {
		const tv = { ...instance, type: 'sonarr' as const };
		const episodes = [
			{ id: 11, seriesId: 5, hasFile: true, monitored: true },
			{ id: 12, seriesId: 5, hasFile: false, monitored: true }
		];
		let reads = 0;
		await arr(
			(method, path, body) => {
				if (path === 'series')
					return [{ id: 5, title: 'S', statistics: { episodeFileCount: 1, sizeOnDisk: 9 } }];
				if (path === 'episode') {
					reads++;
					return episodes;
				}
				if (method === 'PUT')
					for (const e of episodes)
						if ((body!.episodeIds as number[]).includes(e.id)) e.monitored = !!body!.monitored;
			},
			async (url, calls) => {
				const client = new SonarrClient(url, 'fixture', { retries: 0 });
				const options = { ...s, guardFiles: true };
				await check(tv, client, options, secrets);
				await check(tv, client, options, secrets);
				assertEquals(calls, [['PUT', 'episode/monitor', { episodeIds: [11], monitored: false }]]);
				assertEquals(reads, 1);
				await assertRejects(() =>
					duringWindow(1, client, 5, async () => {
						assertEquals(episodes[0].monitored, true);
						// A check during the search leaves the open series alone.
						await check(tv, client, options, secrets);
						assertEquals(episodes[0].monitored, true);
						throw new Error('search failed');
					})
				);
				assertEquals(
					episodes.map((e) => e.monitored),
					[false, true]
				);
				// A crash leaves the window open. It expires and the next check closes it.
				episodes[0].monitored = true;
				put(1, 'control:window', { series: 5, time: Date.now() - 3 * 3600000 });
				await check(tv, client, options, secrets);
				assertEquals(episodes[0].monitored, false);
				client.close();
			}
		);
	})
);

Deno.test('a new title gets its profile before its only search, outside the daily limit', () =>
	temp(async () => {
		const row = (id: number, extra = {}) => ({
			id,
			title: 'Movie ' + id,
			tmdbId: 100 + id,
			year: 2001,
			status: 'released',
			digitalRelease: '2002-01-01T00:00:00Z',
			inCinemas: '2001-01-01T00:00:00Z',
			qualityProfileId: 1,
			hasFile: false,
			monitored: true,
			runtime: 120,
			genres: ['Drama'],
			tags: [],
			...extra
		});
		const movies = [row(1)];
		await arr(
			(method, path, body) => {
				if (path === 'qualityprofile') return [profile, { ...profile, id: 2, name: 'Economy' }];
				if (path === 'movie') return movies;
				if (method === 'GET' && path.startsWith('movie/'))
					return movies.find((m) => m.id === Number(path.slice(6)));
				if (path === 'movie/editor')
					for (const m of movies)
						if ((body!.movieIds as number[]).includes(m.id))
							m.qualityProfileId = body!.qualityProfileId as number;
				if (path === 'command') return { id: 1, status: 'queued' };
			},
			async (url, calls) => {
				const client = new RadarrClient(url, 'fixture', { retries: 0 });
				const rule = {
					name: 'Drama',
					priority: 1,
					target: 2,
					enabled: true,
					when: {
						join: 'AND' as const,
						children: [{ field: 'genres' as const, op: 'includes all' as const, value: 'drama' }]
					}
				};
				const options = {
					...s,
					perDay: 1,
					newPerDay: 1,
					newTitles: true,
					lockDecisions: true,
					rules: [rule]
				};
				history(1, { id: 9, title: 'Used up' }, 'profile', 'applied', 'Rule');
				const run = () => newTitles(instance, client, options, secrets, structuredClone(movies));
				await run();
				assertEquals(calls, [], 'the existing library is only recorded');
				movies.push(row(2), row(3), row(4, { status: 'announced', digitalRelease: undefined }));
				await run();
				const names = calls.map((c) => c[1]);
				assertEquals(names, ['movie/editor', 'movie/editor', 'movie/editor', 'command']);
				assertEquals(calls[3][2], { name: 'MoviesSearch', movieIds: [2] });
				assertEquals(budget(1, 'profile'), 1, 'new titles leave the daily limit alone');
				await run();
				assertEquals(calls.length, 4, 'the daily search limit holds and nothing repeats');
				db.execute("UPDATE chix_history SET time=time-90000000 WHERE kind='new-search'");
				await run();
				assertEquals(calls[4][2], { name: 'MoviesSearch', movieIds: [3] });
				db.execute("UPDATE chix_history SET time=time-90000000 WHERE kind='new-search'");
				await run();
				assertEquals(calls.length, 5, 'an unreleased movie waits for RSS');
				assertEquals(Object.keys(state(1, 'control:decisions', {})).length, 3);
				client.close();
			}
		);
	})
);

Deno.test('Upgrades skips movies that were replaced twice', () =>
	temp(async () => {
		db.exec('CREATE TABLE IF NOT EXISTS database_instances(id INTEGER)');
		const { save } = await import('$lib/server/chix/store.ts');
		const options = structuredClone({ ...s, guardFiles: true });
		options.classification.tiers.movie_compact.profile = 1;
		put(1, 'control:nextFull', Date.now() + 9e6);
		save(1, options, {}, 0, true);
		assertEquals(state(1, 'control:nextFull', 1), 0, 'saving evaluates again right away');
		const control = controller(1, [profile])!;
		const item = { id: 10, profile: 1, bytes: 28e9, hours: 2, resolution: 1080 };
		assert(control.eligible(item));
		const max = options.classification.tiers.movie_compact.max;
		const choice = control.choice({ ...item, score: 5 });
		assertEquals(choice, {
			limit: 21,
			max: max * 2,
			score: 5,
			resolution: 1080,
			minSeeders: 10
		});
		assertEquals(control.choice({ ...item, bytes: 3e9, score: 5 }).limit, 1);
		assert(control.due(10));
		control.missed(10);
		assert(!control.due(10), 'a movie without a match rests');
		assert(control.due(10, Date.now() + 8 * 86400000));
		control.grabbed({ id: 10, title: 'Mock' }, 'Release');
		control.grabbed({ id: 10, title: 'Mock' }, 'Release');
		assert(!controller(1, [profile])!.eligible(item));
	})
);

Deno.test('an upgrade run grabs one smaller release and never uses Radarr search', () =>
	temp(async () => {
		const { runMigrations, loadMigrations } = await import('$db/migrations.ts');
		const { save } = await import('$lib/server/chix/store.ts');
		const { processUpgradeConfig } = await import('$lib/server/upgrades/processor.ts');
		await runMigrations(loadMigrations());
		await runMigrations();
		const quality = { quality: { id: 5, name: 'HD', resolution: 2160 } };
		const base = {
			approved: true,
			rejected: false,
			quality,
			customFormats: [],
			indexerId: 7,
			seeders: 20
		};
		let missing = false;
		await arr(
			(method, path, _body, url) => {
				if (path === 'qualityprofile') return [profile];
				if (path === 'movie')
					return [10, 11].map((id) => ({
						id,
						title: 'Movie ' + id,
						tmdbId: id,
						qualityProfileId: 1,
						hasFile: true,
						monitored: false,
						runtime: 120,
						sizeOnDisk: id * 4e9,
						tags: []
					}));
				if (path === 'moviefile')
					return [10, 11].map((id) => ({
						id: id + 20,
						movieId: id,
						quality,
						customFormats: [],
						customFormatScore: 0
					}));
				if (path === 'release' && method === 'GET' && missing && url?.search.includes('=11'))
					return [];
				if (path === 'release' && method === 'GET')
					return [
						{ ...base, guid: 'large', title: 'Large', size: 43e9, customFormatScore: 9 },
						{ ...base, guid: 'small', title: 'Small', size: 3e9, customFormatScore: -5 }
					];
				if (path === 'tag' && method === 'POST') return { id: 1, label: 'chix' };
				return [];
			},
			async (url, calls) => {
				db.execute(
					"INSERT INTO arr_instances(name,type,url,api_key) VALUES('Local','radarr',?,'fixture')",
					url
				);
				save(1, { ...s, guardFiles: true }, {}, 0, true);
				const filter = {
					id: 'f',
					name: 'Filter',
					enabled: true,
					group: { type: 'group' as const, match: 'all' as const, children: [] },
					selector: 'size_desc',
					count: 1,
					cutoff: 100
				};
				const run = () =>
					processUpgradeConfig(
						{
							id: 1,
							arrInstanceId: 1,
							enabled: true,
							cron: '0 */2 * * *',
							filterMode: 'round_robin',
							filters: [filter],
							currentFilterIndex: 0
						} as unknown as Parameters<typeof processUpgradeConfig>[0],
						{ ...instance, url, api_key: 'fixture' }
					);
				const log = await run();
				assertEquals(log.status, 'success');
				assertEquals(
					log.selection.items.map((i) => i.id),
					[11],
					'largest first'
				);
				assertEquals(calls[0], ['POST', 'release', { guid: 'small', indexerId: 7 }]);
				assertEquals(
					calls.filter((c) => c[1] === 'command'),
					[]
				);
				assertEquals(budget(1, 'upgrade-grab'), 1);
				missing = true;
				const next = await run();
				assertEquals(
					next.selection.items.map((i) => [i.id, i.upgrades.length]),
					[
						[11, 0],
						[10, 1]
					],
					'a miss moves on to the next movie'
				);
			}
		);
	}, true)
);

Deno.test('missing titles are searched evenly, best known first, and not again for a while', () => {
	const now = Date.now();
	const hour = 3600000;
	const options = { missingPerDay: 24, missingDays: 30 };
	const titles = [
		{ id: 1, votes: 5 },
		{ id: 2, votes: 900 },
		{ id: 3, votes: 50 }
	];
	const ids = (searched: Record<number, number>, o = options) =>
		nextMissing(titles, searched, o, now).map((t) => t.id);
	assertEquals(ids({}), [2]);
	assertEquals(ids({ 2: now - hour / 2 }), []);
	assertEquals(ids({ 2: now - hour }), [3]);
	assertEquals(ids({ 2: now - 2 * hour }), [3, 1]);
	assertEquals(ids({ 1: now - 48 * hour, 2: now - 48 * hour, 3: now - 48 * hour }), []);
	assertEquals(ids({ 1: now - 900 * hour, 2: now - 800 * hour, 3: now - 48 * hour }), [1, 2]);
	assertEquals(ids({}, { ...options, missingPerDay: 0 }), []);
	const full = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [100 + i, now - 2 * hour]));
	assertEquals(ids(full), []);
});

Deno.test('only monitored, released titles without a file are searched, once per slot', () =>
	temp(async () => {
		const old = { status: 'released', year: 1980, monitored: true, hasFile: false };
		const movies = [
			{ ...old, id: 1, title: 'Has file', hasFile: true },
			{ ...old, id: 2, title: 'Not monitored', monitored: false },
			{ ...old, id: 3, title: 'Announced', status: 'announced' },
			{ ...old, id: 4, title: 'Missing' }
		];
		await arr(
			() => ({ id: 1 }),
			async (url, calls) => {
				const client = new RadarrClient(url, 'fixture', { retries: 0 });
				const options = { ...s, enabled: true, missingPerDay: 24 };
				const run = (o = options) => searchMissing(instance, client, o, movies as never);
				await run({ ...options, missingPerDay: 0 });
				assertEquals(calls, []);
				await run();
				await run();
				assertEquals(calls, [['POST', 'command', { name: 'MoviesSearch', movieIds: [4] }]]);
				client.close();
			}
		);
	})
);
