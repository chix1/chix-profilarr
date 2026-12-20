import { assert, assertEquals } from '@std/assert';
import {
	audience,
	classificationDefaults,
	classificationFacts,
	classify,
	DAY,
	relevance,
	runtime,
	stabilize,
	tierKeys,
	upgradeClassification,
	validateClassification,
	visual,
	type Classification,
	type Metadata
} from '$shared/chix/classification.ts';
import {
	baselineRules,
	exportConfiguration,
	importConfiguration,
	resetToBaseline
} from '$shared/chix/baseline.ts';
import { decide, explain, type Facts } from '$shared/chix/rules.ts';
import { defaults, validate } from '$shared/chix/settings.ts';

const now = Date.parse('2026-12-18T00:00:00Z');
const movie = (extra: Partial<Metadata> = {}): Metadata => ({
	kind: 'movie',
	genres: [35],
	imdb: { value: 7.5, votes: 100000, scale: 10 },
	original: '2020-01-01',
	runtime: 120,
	...extra
});
const series = (extra: Partial<Metadata> = {}, hours = 10): Metadata => ({
	kind: 'tv',
	status: 'Ended',
	first: '2015-01-01',
	episodes: Array.from({ length: hours }, (_, i) => ({
		season: 1,
		number: i + 1,
		runtime: 60,
		aired: '2015-01-01'
	})),
	...extra
});
// Every tier mapped to its own profile ID: index + 1.
function mapped(c = classificationDefaults()) {
	tierKeys.forEach((k, i) => (c.tiers[k].profile = i + 1));
	return c;
}
/** Runs classification and then the shipped baseline rules, exactly as Preview does. */
function pick(m: Metadata, c: Classification = mapped(), current = 99) {
	const d = classify(m, c, 'tmdb:1', now);
	const facts = classificationFacts(d) as Facts;
	const rules = baselineRules(m.kind).map((r) => ({ ...r, target: c.tiers[r.tier!].profile }));
	const result = decide(facts, current, rules, 0, now);
	return { ...d, rule: result.rule?.baseline, tier: result.rule?.tier, facts, rules };
}
const withKeywords = () => {
	const c = mapped();
	// Synthetic IDs belong only to deterministic fixtures, never the seed catalog.
	c.keywords.forEach((k, i) => Object.assign(k, { id: i + 1, verified: 'fixture' }));
	return c;
};
const kw = (c: Classification, name: string) => c.keywords.find((k) => k.name === name)!.id!;

Deno.test('every required genre combination, independent of order and duplicates', () => {
	const c = withKeywords();
	const examples: [number[], string | undefined, string, ('movie' | 'tv')?][] = [
		[[35, 28, 878], undefined, 'HIGH'],
		[[878, 35, 28], undefined, 'HIGH'],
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
	for (const [genres, keyword, expected, kind] of examples) {
		const m = movie({ kind: kind ?? 'movie', genres, keywords: keyword ? [kw(c, keyword)] : [] });
		assertEquals(visual(m, c).value, expected, JSON.stringify([genres, keyword]));
		assertEquals(visual({ ...m, genres: [...genres].reverse() }, c).value, expected);
		assertEquals(visual({ ...m, genres: [...genres, ...genres] }, c).value, expected);
	}
	// One visual genre twice is still one visual genre.
	assertEquals(visual(movie({ genres: [28, 28] }), c).value, 'MEDIUM');
	// Unknown genres are never Low.
	assertEquals(visual(movie({ genres: [35, 999999] }), c).value, 'MEDIUM');
	assertEquals(visual(movie({ genres: [999999] }), c).value, 'UNKNOWN');
	assertEquals(visual(movie({ genres: [35], unmapped: ['Sport'] }), c).value, 'MEDIUM');
	// A strong visual keyword without a relevant genre does not count.
	assertEquals(
		visual(movie({ genres: [18], keywords: [kw(c, 'space opera')] }), c).value,
		'MEDIUM'
	);
	// Weak Low never overrides Medium.
	assertEquals(
		visual(movie({ genres: [99], keywords: [kw(c, 'mockumentary')] }), c).value,
		'MEDIUM'
	);
});

Deno.test('unverified keywords stay inactive and the seed contains no invented IDs', () => {
	const c = classificationDefaults();
	assert(validateClassification(c));
	assert(c.keywords.every((k) => !k.id && !k.verified));
	assertEquals(visual(movie({ genres: [35, 878], keywords: [1, 2, 3] }), c).value, 'MEDIUM');
	c.tiers.movie_compact.target = 99;
	assert(!validateClassification(c));
});

Deno.test('audience sources, inclusive limits, Swedish adjustment once and alternatives', () => {
	const c = classificationDefaults();
	const a = (extra: Partial<Metadata>) => audience(movie(extra), c);
	assertEquals(a({ imdb: { value: 8, votes: 250000, scale: 10 } }).value, 'EXCEPTIONAL');
	assertEquals(a({ imdb: { value: 7.99, votes: 250000, scale: 10 } }).value, 'HIGH');
	assertEquals(
		a({ language: 'sv', countries: ['SE'], imdb: { value: 8, votes: 50000, scale: 10 } }).value,
		'EXCEPTIONAL'
	);
	assertEquals(
		a({ language: 'sv', countries: ['SE'], imdb: { value: 8, votes: 49999, scale: 10 } }).value,
		'HIGH'
	);
	// IMDb votes are never combined with a TMDb rating.
	const mixed = a({
		imdb: { value: 8, votes: 0, scale: 10 },
		tmdb: { value: 7.3, votes: 1000, scale: 10 }
	});
	assertEquals([mixed.source, mixed.value], ['tmdb', 'HIGH']);
	assertEquals(a({ imdb: { value: 8, votes: 0, scale: 10 }, tmdb: undefined }).value, 'UNKNOWN');
	assertEquals(a({ imdb: undefined, tmdb: undefined }).value, 'UNKNOWN');
	assertEquals(a({ imdb: { value: 6.5, votes: 500000, scale: 10 } }).value, 'HIGH');
	assertEquals(a({ imdb: { value: 8.2, votes: 10000, scale: 10 } }).value, 'HIGH');
	assertEquals(
		a({ language: 'sv', imdb: { value: 8.2, votes: 2000, scale: 10 } }).value,
		'HIGH',
		'regional multiplier applies to alternatives'
	);
	c.regions.push({ languages: ['sv'], countries: [], multiplier: 0.5 });
	assertEquals(
		a({ language: 'sv', countries: ['SE'], imdb: { value: 8, votes: 50000, scale: 10 } }).value,
		'EXCEPTIONAL',
		'several regional matches still apply one multiplier'
	);
});

Deno.test('hysteresis keeps only an earlier qualification from the same source', () => {
	const c = classificationDefaults();
	const before = audience(movie({ imdb: { value: 8, votes: 250000, scale: 10 } }), c);
	const m = movie({ imdb: { value: 7.8, votes: 225000, scale: 10 } });
	assertEquals(audience(m, c, before).value, 'EXCEPTIONAL');
	assertEquals(audience(m, c).value, 'HIGH');
	assertEquals(
		audience(movie({ imdb: { value: 7.79, votes: 250000, scale: 10 } }), c, before).value,
		'HIGH'
	);
	assertEquals(
		audience({ ...m, imdb: undefined, tmdb: { value: 7.8, votes: 4500, scale: 10 } }, c, before)
			.value,
		'HIGH'
	);
});

Deno.test('release windows, restorations and series relevance', () => {
	const c = classificationDefaults();
	const m = movie({ original: new Date(now - 365 * DAY).toISOString() });
	assertEquals(relevance(m, c, now - 1), 'NEW');
	assertEquals(relevance(m, c, now), 'ESTABLISHED');
	assertEquals(
		relevance(movie({ original: '1980-01-01', digital: '2026-12-01' }), c, now),
		'ESTABLISHED'
	);
	assertEquals(relevance(movie({ original: '2027-03-01' }), c, now), 'UPCOMING');
	assertEquals(relevance(movie({ original: undefined }), c, now), 'UNKNOWN');
	const tv: Metadata = {
		kind: 'tv',
		status: 'Continuing',
		first: '2020-01-01',
		episodes: [
			{ season: 1, number: 1, aired: '2020-01-01' },
			{ season: 0, number: 1, aired: '2026-12-01' }
		]
	};
	assertEquals(relevance(tv, c, now), 'ESTABLISHED', 'continuing without recent episodes');
	tv.episodes!.push({ season: 2, number: 1, aired: '2027-03-01' });
	assertEquals(relevance(tv, c, now), 'ACTIVE', 'confirmed episode within 180 days');
	tv.status = 'Ended';
	assertEquals(relevance(tv, c, now), 'ESTABLISHED');
	assertEquals(relevance({ ...tv, first: '2027-02-01', episodes: [] }, c, now), 'UPCOMING');
	assertEquals(relevance({ ...tv, first: '2026-06-01', episodes: [] }, c, now), 'NEW');
});

Deno.test('runtime uses medians, includes known future episodes and excludes specials', () => {
	const m: Metadata = {
		kind: 'tv',
		episodes: [
			{ season: 1, number: 1, runtime: 60 },
			{ season: 1, number: 2 },
			{ season: 2, number: 1, runtime: 30 },
			{ season: 2, number: 2 },
			{ season: 0, number: 1, runtime: 5000 }
		]
	};
	assertEquals(runtime(m), 3);
	assertEquals(runtime({ kind: 'tv', episodes: [{ season: 1, number: 1 }] }), undefined);
	assertEquals(runtime({ kind: 'tv', runtime: 45, episodes: [{ season: 1, number: 1 }] }), 0.75);
});

Deno.test('baseline rules choose the specified tiers for movies', () => {
	const c = withKeywords();
	const exceptional = { value: 8.6, votes: 2000000, scale: 10 };
	const cases: [Partial<Metadata>, string, string][] = [
		[{ genres: [12, 18, 878], imdb: exceptional }, 'M02', 'movie_cinematic'],
		[{ genres: [28, 878], imdb: { value: 7.5, votes: 60000, scale: 10 } }, 'M04', 'movie_premium'],
		[{ genres: [28, 878], imdb: undefined, original: '2026-12-01' }, 'M05', 'movie_premium'],
		[{ genres: [28, 878], imdb: undefined, original: '2027-02-01' }, 'M05', 'movie_premium'],
		[{ genres: [18], imdb: exceptional }, 'M06', 'movie_premium'],
		[
			{ genres: [18], imdb: { value: 5, votes: 50000, scale: 10 }, original: '2026-11-01' },
			'M07',
			'movie_premium'
		],
		[{ genres: [28, 878], imdb: { value: 5, votes: 50000, scale: 10 } }, 'M08', 'movie_standard'],
		[{ genres: [18], imdb: { value: 6.5, votes: 20000, scale: 10 } }, 'M09', 'movie_standard'],
		[
			{ genres: [35, 10749], imdb: { value: 7.5, votes: 60000, scale: 10 } },
			'M10',
			'movie_standard'
		],
		[
			{ genres: [35, 10749], imdb: { value: 5, votes: 60000, scale: 10 }, original: '2026-11-01' },
			'M11',
			'movie_standard'
		],
		[{ genres: [] }, 'M12', 'movie_standard'],
		[{ genres: [35, 10749], imdb: undefined }, 'M13', 'movie_standard'],
		[
			{ genres: [35, 10749], imdb: { value: 5, votes: 60000, scale: 10 }, original: undefined },
			'M14',
			'movie_standard'
		],
		[{ genres: [35, 10749], imdb: { value: 5, votes: 60000, scale: 10 } }, 'M15', 'movie_compact'],
		[{ genres: [18], imdb: { value: 5, votes: 60000, scale: 10 } }, 'M15', 'movie_compact']
	];
	for (const [extra, rule, tier] of cases) {
		const r = pick(movie(extra), c);
		assertEquals([r.rule, r.tier], [rule, tier], JSON.stringify(extra));
	}
	c.awards = [
		{
			tmdbId: 7,
			kind: 'movie',
			category: 'Academy Award – Visual Effects',
			source: 'fixture',
			verified: true
		}
	];
	const award = pick(
		movie({ tmdbId: 7, genres: [18], imdb: { value: 7.4, votes: 60000, scale: 10 } }),
		c
	);
	assertEquals([award.visual, award.rule, award.tier], ['HIGH', 'M03', 'movie_cinematic']);
	c.awards[0].verified = false;
	assertEquals(
		pick(movie({ tmdbId: 7, genres: [18], imdb: { value: 7.4, votes: 60000, scale: 10 } }), c).rule,
		'M09'
	);
});

Deno.test('baseline rules choose the specified tiers for series, within budget only', () => {
	const c = mapped();
	const ex = { value: 9, votes: 500000, scale: 10 };
	const high = { value: 8, votes: 30000, scale: 10 };
	// The four examples from the specification.
	const friends = pick(series({ genres: [35], imdb: ex }, 88), c);
	assertEquals([friends.rule, friends.tier], ['T02', 'tv_compact']);
	const sopranos = pick(series({ genres: [80, 18], imdb: ex }, 80), c);
	assertEquals([sopranos.rule, sopranos.tier], ['T08', 'tv_standard']);
	const mandalorian = pick(series({ genres: [10759, 10765], imdb: high }, 16), c);
	assertEquals([mandalorian.rule, mandalorian.tier], ['T04', 'tv_cinematic']);
	assertEquals(pick(series({ genres: [10759, 10765], imdb: ex }, 60), c).rule, 'T03');
	assertEquals(
		pick(series({ genres: [10759, 10765], imdb: ex }, 61), c).rule,
		'T07',
		'over 60 hours'
	);
	c.maxTVGB = 150;
	assertEquals(
		pick(series({ genres: [10759, 10765], imdb: ex }, 55), c).rule,
		'T07',
		'over budget'
	);
	c.maxTVGB = 250;
	c.maxTVHours = 90;
	assertEquals(
		pick(series({ genres: [10759, 10765], imdb: ex }, 80), c).rule,
		'T07',
		'rule keeps 60 h'
	);
	const fresh = series({ genres: [10759, 10765], imdb: undefined, first: '2026-06-01' }, 30);
	fresh.episodes!.forEach((e) => (e.aired = '2026-06-01'));
	assertEquals(pick(fresh, c).rule, 'T05');
	assertEquals(
		pick(series({ genres: [10759, 10765], imdb: { value: 7, votes: 6000, scale: 10 } }, 12), c)
			.rule,
		'T06'
	);
	assertEquals(
		pick(series({ genres: [18], imdb: { value: 5, votes: 6000, scale: 10 } }, 12), c).rule,
		'T13'
	);
	const unknownRuntime = series({ genres: [10759, 10765], imdb: ex }, 1);
	unknownRuntime.episodes = [{ season: 1, number: 1, aired: '2015-01-01' }];
	const r = pick(unknownRuntime, c);
	assertEquals(
		[r.hours, r.rule],
		[undefined, 'T07'],
		'uncertain runtime never upgrades to Cinematic'
	);
	// A low-visual series stays Compact even with exceptional ratings.
	assertEquals(pick(series({ genres: [10764], imdb: ex }, 5), c).rule, 'T02');
});

Deno.test('TV awards raise one step and never bypass the storage budget', () => {
	const c = mapped();
	const tv = series({ tmdbId: 1, genres: [35], imdb: { value: 9, votes: 500000, scale: 10 } }, 61);
	c.awards = ['Emmy – Cinematography', 'Emmy – Special Visual Effects'].map((category) => ({
		tmdbId: 1,
		kind: 'tv' as const,
		category,
		source: 'fixture',
		verified: true
	}));
	assertEquals(visual(tv, c).value, 'MEDIUM');
	tv.genres = [18];
	assertEquals(visual(tv, c).value, 'HIGH');
	assertEquals(pick(tv, c).rule, 'T07');
});

Deno.test('explanation lists rules in order with the selected one', () => {
	const r = pick(movie({ genres: [12, 18, 878], imdb: { value: 8.6, votes: 2000000, scale: 10 } }));
	const trace = explain(r.facts, r.rules);
	assertEquals(trace[0], {
		name: 'M02 · High visual · Exceptional audience',
		id: 'M02',
		result: true
	});
	assertEquals(trace.length, 14);
});

Deno.test('confirmation waits, pauses on metadata errors and restarts on a changed target', () => {
	const c = mapped();
	const compact = c.tiers.movie_compact.profile,
		standard = c.tiers.movie_standard.profile,
		cinematic = c.tiers.movie_cinematic.profile;
	const input = { target: standard, current: compact, incomplete: false, existing: true };
	const a = stabilize(c, input, undefined, now);
	assert(a.waiting.startsWith('Pending confirmation · 7 days'));
	assertEquals(a.direction, 'upgrade');
	const saved = structuredClone(a.state);
	assertEquals(stabilize(c, input, saved, now + 7 * DAY).waiting, '');
	const paused = stabilize(c, { ...input, incomplete: true }, saved, now + 6 * DAY);
	assert(paused.waiting.startsWith('Insufficient metadata'));
	assertEquals(paused.state.elapsed, 0, 'pausing keeps progress');
	const progress = stabilize(c, input, saved, now + 3 * DAY);
	const interrupted = stabilize(
		c,
		{ ...input, target: cinematic, incomplete: true },
		progress.state,
		now + 4 * DAY
	);
	assertEquals([interrupted.state.target, interrupted.state.elapsed], [standard, 3 * DAY]);
	const continued = stabilize(c, input, interrupted.state, now + 20 * DAY);
	assertEquals(continued.state.elapsed, 3 * DAY, 'paused time does not count');
	const changed = stabilize(c, { ...input, target: cinematic }, progress.state, now + 30 * DAY);
	assertEquals(changed.state.elapsed, 0, 'a changed recommendation restarts the count');
	const down = stabilize(c, { ...input, target: compact, current: standard }, undefined, now);
	assert(down.waiting.includes('30 days'));
	assertEquals(down.direction, 'downgrade');
	const unknownTier = stabilize(c, { ...input, current: 999 }, undefined, now);
	assert(unknownTier.waiting.includes('30 days'), 'unknown current tier uses the downgrade delay');
	const initial = stabilize(c, { ...input, existing: false }, undefined, now);
	assertEquals(initial.waiting, '', 'a new title is assigned immediately');
	assertEquals(
		stabilize(c, { ...input, existing: false }, structuredClone(initial.state), now + 1).waiting,
		''
	);
	const persisted = JSON.parse(JSON.stringify(saved));
	assertEquals(
		stabilize(c, input, persisted, now + 8 * DAY).waiting,
		'',
		'state survives serialization'
	);
});

Deno.test('seeded settings validate and baseline management keeps instance data', () => {
	for (const kind of ['movie', 'tv'] as const) {
		const s = { ...structuredClone(defaults), rules: baselineRules(kind) };
		assert(validate(s), kind);
		assert(!s.enabled && !s.scheduled, 'automation stays off');
	}
	const c = mapped();
	c.overrides['tmdb:1'] = 'HIGH';
	c.locks['tmdb:2'] = 3;
	c.keywords[0].id = 55;
	c.keywords[0].verified = 'fixture';
	c.maxMovieGB = 40;
	const reset = resetToBaseline('movie', c);
	assertEquals(reset.classification.maxMovieGB, 20);
	assertEquals(reset.classification.tiers.movie_premium.profile, 2);
	assertEquals(reset.classification.overrides, { 'tmdb:1': 'HIGH' });
	assertEquals(reset.classification.locks, { 'tmdb:2': 3 });
	assertEquals(reset.classification.keywords[0].id, 55);
	const exported = exportConfiguration('movie', reset.rules, c);
	assertEquals(exported.classification.tiers.movie_premium.profile, 0);
	assertEquals(exported.classification.locks, {});
	const target = classificationDefaults();
	target.tiers.movie_premium.profile = 9;
	const imported = importConfiguration(JSON.parse(JSON.stringify(exported)), 'movie', target);
	assertEquals(imported.classification.tiers.movie_premium.profile, 9);
	assertEquals(imported.classification.maxMovieGB, 40);
	let refused = false;
	try {
		importConfiguration(exported, 'tv', target);
	} catch {
		refused = true;
	}
	assert(refused, 'a Radarr export is not imported into Sonarr');
});

Deno.test('local evaluation handles 10000 movies and 100000 ordinary episodes', () => {
	const c = mapped();
	for (let i = 0; i < 10000; i++) assertEquals(pick(movie(), c).tier, 'movie_standard');
	const episodes = Array.from({ length: 100 }, (_, i) => ({
		season: 1,
		number: i + 1,
		runtime: 45,
		aired: '2020-01-01'
	}));
	for (let i = 0; i < 1000; i++) {
		const r = pick(
			{
				kind: 'tv',
				genres: [10759, 10765],
				episodes,
				status: 'Ended',
				imdb: { value: 9, votes: 200000, scale: 10 }
			},
			c
		);
		assertEquals([r.hours, r.tier], [75, 'tv_standard']);
	}
});

Deno.test('baseline 2 drops the twelve unresolved keywords and keeps user entries', () => {
	const retired = [
		'interstellar travel',
		'interplanetary travel',
		'galactic war',
		'magical world',
		'mythological creature',
		'superpowers',
		'superhero universe',
		'powered armor',
		'large scale battle',
		'deep sea exploration',
		'ocean life',
		'situation comedy'
	];
	const seed = classificationDefaults();
	assertEquals(seed.baseline, 2);
	assertEquals(seed.keywords.length, 136);
	assert(!seed.keywords.some((k) => retired.includes(k.name)), 'not in the seed');
	assert(
		!resetToBaseline('movie', seed).classification.keywords.some((k) => retired.includes(k.name))
	);
	assertEquals(seed.tiers.movie_cinematic.source, {
		database: 'dumpstarr',
		profile: 'Movies 2160p'
	});
	assertEquals(seed.tiers.tv_compact.source, { database: 'dictionarry', profile: '1080p Compact' });
	// A baseline 1 installation: the shipped entries, one edited, one verified, one own keyword.
	const old = structuredClone(seed) as Classification;
	old.baseline = 1;
	for (const t of Object.values(old.tiers)) delete t.source;
	const shipped = (name: string, group: string, level: 'high' | 'strongLow', genres: number[]) => ({
		name,
		group,
		level,
		genres
	});
	old.keywords.push(
		shipped('galactic war', 'Space', 'high', [10759, 12, 28, 10765, 878]),
		shipped('ocean life', 'Nature', 'high', [99, 12, 10759]),
		shipped('situation comedy', 'Strong Low', 'strongLow', []),
		{ ...shipped('superpowers', 'Superheroes', 'high', [28]), group: 'Mine' },
		{
			...shipped('powered armor', 'Superheroes', 'high', [28, 12, 14, 878, 16, 10759, 10765]),
			id: 9,
			verified: 'x'
		},
		shipped('my keyword', 'Custom', 'high', [])
	);
	old.tiers.movie_premium.profile = 4;
	const upgraded = upgradeClassification(old);
	const names = upgraded.keywords.map((k) => k.name);
	assert(!names.includes('galactic war') && !names.includes('ocean life'));
	assert(!names.includes('situation comedy'));
	assert(names.includes('superpowers'), 'edited entry kept');
	assert(names.includes('powered armor'), 'verified entry kept');
	assert(names.includes('my keyword'), 'own keyword kept');
	assertEquals(upgraded.tiers.movie_premium.profile, 4, 'mapping kept');
	assertEquals(upgraded.tiers.movie_premium.source, seed.tiers.movie_premium.source);
	assertEquals(upgradeClassification(upgraded), upgraded, 'idempotent');
	assert(validateClassification(upgraded));
	const noDefault = structuredClone(upgraded);
	noDefault.tiers.tv_standard.source = null;
	assertEquals(upgradeClassification(noDefault).tiers.tv_standard.source, null, 'opt-out kept');
});
