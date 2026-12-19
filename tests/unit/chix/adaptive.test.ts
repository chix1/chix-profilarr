import { assertEquals, assert } from '@std/assert';
import { baseline, validateAdaptive } from '$shared/chix/adaptive-config.ts';
import {
	visual,
	audience,
	relevance,
	evaluate,
	runtime,
	stabilize,
	DAY,
	type Metadata
} from '$shared/chix/adaptive.ts';
const now = Date.parse('2026-12-18T00:00:00Z');
const movie = (extra: Partial<Metadata> = {}): Metadata => ({
	kind: 'movie',
	genres: [35],
	imdb: { value: 7.5, votes: 100000, scale: 10 },
	original: '2020-01-01',
	runtime: 120,
	...extra
});
Deno.test('adaptive complete genre matrix and order invariance', () => {
	const c = baseline();
	const examples: [number[], string | undefined, string, ('movie' | 'tv')?][] = [
		[[35, 28, 878], undefined, 'HIGH'],
		[[35, 28], undefined, 'MEDIUM'],
		[[35, 878], undefined, 'MEDIUM'],
		[[35, 878], 'space opera', 'HIGH'],
		[[35, 10749], undefined, 'LOW'],
		[[35, 18], undefined, 'MEDIUM'],
		[[35, 18], 'sitcom', 'LOW'],
		[[35, 27], undefined, 'MEDIUM'],
		[[35, 80], undefined, 'MEDIUM'],
		[[35, 10751], undefined, 'LOW'],
		[[35, 16], undefined, 'MEDIUM'],
		[[16, 12, 14], undefined, 'HIGH'],
		[[16, 35], 'sitcom', 'LOW'],
		[[18, 80], 'organized crime', 'MEDIUM'],
		[[18, 36], 'world war ii', 'MEDIUM'],
		[[10752, 28], undefined, 'HIGH'],
		[[10752, 18], 'tank battle', 'HIGH'],
		[[99], 'wildlife', 'HIGH'],
		[[99], 'true crime', 'MEDIUM'],
		[[99], 'interview', 'MEDIUM'],
		[[18, 10749], undefined, 'MEDIUM'],
		[[878], 'time travel', 'MEDIUM'],
		[[878], 'space travel', 'HIGH'],
		[[10759, 10765], undefined, 'HIGH', 'tv'],
		[[10768], undefined, 'MEDIUM', 'tv'],
		[[10768], 'naval battle', 'HIGH', 'tv'],
		[[10764], undefined, 'LOW', 'tv'],
		[[10762, 10751], undefined, 'MEDIUM', 'tv'],
		[[], undefined, 'UNKNOWN']
	];
	// Synthetic IDs belong only to deterministic fixtures, never the seed catalog.
	c.keywords.forEach((k, i) => {
		k.id = i + 1;
		k.verified = 'fixture';
	});
	for (const [genres, keyword, expected, kind] of examples) {
		const m = movie({
			kind: kind ?? 'movie',
			genres,
			keywords: keyword ? [c.keywords.find((k) => k.name === keyword)!.id!] : []
		});
		assertEquals(visual(m, c).value, expected, JSON.stringify([genres, keyword]));
		assertEquals(visual({ ...m, genres: [...genres].reverse() }, c).value, expected);
	}
	assertEquals(visual(movie({ genres: [28, 28] }), c).value, 'MEDIUM');
	assertEquals(visual(movie({ genres: [35, 999999] }), c).value, 'MEDIUM');
	assertEquals(visual(movie({ genres: [999999] }), c).value, 'UNKNOWN');
});
Deno.test('adaptive seed validation and unresolved keywords', () => {
	const c = baseline();
	assert(validateAdaptive(c));
	assert(c.keywords.every((k) => !k.id && !k.verified));
	assert(!c.enabled && !c.automatic);
	c.profiles.movie_compact.target = 99;
	assert(!validateAdaptive(c));
});
Deno.test(
	'audience provenance, inclusive boundaries, Swedish adjustment once and alternatives',
	() => {
		const c = baseline();
		assertEquals(
			audience(movie({ imdb: { value: 8, votes: 250000, scale: 10 } }), c).value,
			'EXCEPTIONAL'
		);
		assertEquals(
			audience(
				movie({ language: 'sv', countries: ['SE'], imdb: { value: 8, votes: 50000, scale: 10 } }),
				c
			).value,
			'EXCEPTIONAL'
		);
		assertEquals(
			audience(
				movie({ language: 'sv', countries: ['SE'], imdb: { value: 8, votes: 10000, scale: 10 } }),
				c
			).value,
			'HIGH'
		);
		assertEquals(
			audience(
				movie({
					imdb: { value: 8, votes: 0, scale: 10 },
					tmdb: { value: 7.3, votes: 1000, scale: 10 }
				}),
				c
			).source,
			'tmdb'
		);
		assertEquals(
			audience(movie({ imdb: { value: 8, votes: 0, scale: 10 }, tmdb: undefined }), c).value,
			'UNKNOWN'
		);
		assertEquals(
			audience(movie({ imdb: { value: 6.5, votes: 500000, scale: 10 } }), c).value,
			'HIGH'
		);
		assertEquals(
			audience(movie({ imdb: { value: 8.2, votes: 10000, scale: 10 } }), c).value,
			'HIGH'
		);
	}
);
Deno.test('hysteresis only retains a previously qualified condition and source', () => {
	const c = baseline();
	const before = audience(movie({ imdb: { value: 8, votes: 250000, scale: 10 } }), c);
	const m = movie({ imdb: { value: 7.8, votes: 225000, scale: 10 } });
	assertEquals(audience(m, c, before).value, 'EXCEPTIONAL');
	assertEquals(audience(m, c).value, 'HIGH');
	assertEquals(
		audience({ ...m, imdb: undefined, tmdb: { value: 7.8, votes: 4500, scale: 10 } }, c, before)
			.value,
		'HIGH'
	);
});
Deno.test('release boundary, restored movie and inactive continuing series', () => {
	const c = baseline();
	const m = movie({ original: new Date(now - 365 * DAY).toISOString() });
	assertEquals(relevance(m, c, now - 1), 'NEW');
	assertEquals(relevance(m, c, now), 'ESTABLISHED');
	assertEquals(
		relevance(movie({ original: '1980-01-01', digital: '2026-12-01' }), c, now),
		'ESTABLISHED'
	);
	const tv: Metadata = {
		kind: 'tv',
		status: 'Continuing',
		first: '2020-01-01',
		episodes: [
			{ season: 1, number: 1, aired: '2020-01-01' },
			{ season: 0, number: 1, aired: '2026-12-01' }
		]
	};
	assertEquals(relevance(tv, c, now), 'ESTABLISHED');
});
Deno.test('runtime medians, future episodes, specials, cinematic budget', () => {
	const c = baseline();
	const m: Metadata = {
		kind: 'tv',
		genres: [10759, 10765],
		imdb: { value: 9, votes: 200000, scale: 10 },
		status: 'Ended',
		episodes: [
			{ season: 1, number: 1, runtime: 60, aired: '2020-01-01' },
			{ season: 1, number: 2, aired: '2020-01-02' },
			{ season: 0, number: 1, runtime: 5000 }
		],
		runtime: 45
	};
	assertEquals(runtime(m), 2);
	assertEquals(evaluate(m, c, 'tvdb:1', now).target, 'tv_cinematic');
	m.episodes = Array.from({ length: 61 }, (_, i) => ({
		season: 1,
		number: i + 1,
		runtime: 60,
		aired: '2020-01-01'
	}));
	assertEquals(evaluate(m, c, 'tvdb:1', now).target, 'tv_standard');
	m.episodes = m.episodes.slice(0, 40);
	c.maxTVGB = 100;
	assertEquals(evaluate(m, c, 'tvdb:1', now).target, 'tv_standard');
	m.episodes = [{ season: 1, number: 1 }];
	m.runtime = undefined;
	assertEquals(runtime(m), undefined);
	assertEquals(evaluate(m, c, 'tvdb:1', now).target, 'tv_standard');
});
Deno.test('confirmation persists, pauses on metadata errors and resets on changed target', () => {
	const c = baseline();
	c.enabled = true;
	c.mappings = { movie_compact: 1, movie_standard: 2 };
	const d = evaluate(movie(), c, 'tmdb:1', now);
	const a = stabilize(d, c, undefined, now, 1, true, 1);
	assertEquals(a.blocked, 'Pending confirmation');
	const saved = JSON.parse(JSON.stringify(a.state));
	assertEquals(stabilize(d, c, saved, now + 7 * DAY, 1, true, 1).blocked, '');
	const error = { ...d, metadata: { ...d.metadata, error: 'offline' } };
	const paused = stabilize(error, c, saved, now + 6 * DAY, 1, true, 1);
	const resumed = stabilize(d, c, paused.state, now + 50 * DAY, 1, true, 1);
	assertEquals(resumed.blocked, 'Pending confirmation');
	assertEquals(resumed.state.elapsed, 0);
	const progress = stabilize(d, c, saved, now + 3 * DAY, 1, true, 1);
	const interrupted = stabilize(
		{ ...error, target: 'movie_compact' },
		c,
		progress.state,
		now + 4 * DAY,
		1,
		true,
		1
	);
	assertEquals(interrupted.state.target, d.target);
	assertEquals(interrupted.state.elapsed, 3 * DAY);
	const continued = stabilize(d, c, interrupted.state, now + 20 * DAY, 1, true, 1);
	assertEquals(continued.state.elapsed, 3 * DAY);
	const other = { ...d, target: 'movie_compact' as const, mapped: 1 };
	assertEquals(stabilize(other, c, saved, now + 30 * DAY, 2, true, 1).state.elapsed, 0);
	c.locks['tmdb:1'] = 'movie_compact';
	assertEquals(evaluate(movie(), c, 'tmdb:1', now).rule, 'Manual lock');
});

Deno.test(
	'new films can qualify without votes and initial assignment survives evaluation persistence',
	() => {
		const c = baseline();
		c.mappings.movie_premium = 2;
		c.mappings.movie_standard = 1;
		const m = movie({ genres: [28, 878], imdb: undefined, original: '2026-12-01' });
		const d = evaluate(m, c, 'tmdb:1', now);
		assertEquals(d.rule, 'M05');
		const initial = stabilize(d, c, undefined, now, 1, false, 1);
		assertEquals(initial.blocked, '');
		assertEquals(
			stabilize(d, c, JSON.parse(JSON.stringify(initial.state)), now + 1, 1, false, 1).blocked,
			''
		);
		assertEquals(stabilize(d, c, undefined, now, 1, true, 1).blocked, 'Pending confirmation');
	}
);

Deno.test(
	'awards never bypass TV budget and low TV stays compact despite exceptional audience',
	() => {
		const c = baseline();
		const tv: Metadata = {
			kind: 'tv',
			tmdbId: 1,
			genres: [35],
			imdb: { value: 9, votes: 500000, scale: 10 },
			status: 'Ended',
			episodes: [{ season: 1, number: 1, runtime: 60, aired: '2020-01-01' }]
		};
		assertEquals(evaluate(tv, c, 'tvdb:1', now).rule, 'T02');
		c.awards = [
			{
				tmdbId: 1,
				kind: 'tv',
				category: 'Emmy – Cinematography',
				source: 'fixture',
				verified: true
			},
			{
				tmdbId: 1,
				kind: 'tv',
				category: 'Emmy – Special Visual Effects',
				source: 'fixture',
				verified: true
			}
		];
		assertEquals(visual(tv, c).value, 'MEDIUM');
		tv.genres = [18];
		tv.episodes = Array.from({ length: 61 }, (_, i) => ({
			season: 1,
			number: i + 1,
			runtime: 60,
			aired: '2020-01-01'
		}));
		assertEquals(visual(tv, c).value, 'HIGH');
		assertEquals(evaluate(tv, c, 'tvdb:1', now).target, 'tv_standard');
	}
);

Deno.test('local evaluation handles 10000 movies and 100000 ordinary episodes', () => {
	const c = baseline();
	let evaluated = 0;
	for (let i = 0; i < 10000; i++) {
		assertEquals(evaluate(movie(), c, 'tmdb:' + i, now).target, 'movie_standard');
		evaluated++;
	}
	const episodes = Array.from({ length: 100 }, (_, i) => ({
		season: 1,
		number: i + 1,
		runtime: 45,
		aired: '2020-01-01'
	}));
	for (let i = 0; i < 1000; i++) {
		const d = evaluate(
			{
				kind: 'tv',
				genres: [10759, 10765],
				episodes,
				status: 'Ended',
				imdb: { value: 9, votes: 200000, scale: 10 }
			},
			c,
			'tvdb:' + i,
			now
		);
		assertEquals(d.hours, 75);
		assertEquals(d.target, 'tv_standard');
		evaluated++;
	}
	assertEquals(evaluated, 11000);
});
