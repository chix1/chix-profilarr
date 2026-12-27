import { assertEquals } from '@std/assert';
import { acceptable } from '$shared/chix/control.ts';
import { pickSeasonPacks, version, type Pack } from '$shared/chix/seasons.ts';
import { fillSeasons, replaceSeasons } from '$lib/server/chix/seasons.ts';
import { controller } from '$lib/server/chix/control.ts';
import { save, state } from '$lib/server/chix/store.ts';
import { SonarrClient } from '$arr/clients/sonarr.ts';
import type { SonarrEpisodeFile, SonarrSeries } from '$arr/types.ts';
import { db } from '$db/db.ts';
import { profile, s, temp } from './fixture.ts';

const pack = (title: string, group: string | null, gb: number, score = 900, more = {}): Pack => ({
	title,
	releaseGroup: group,
	size: gb * 1e9,
	customFormatScore: score,
	approved: true,
	rejected: false,
	seeders: 10,
	...more
});
const season = (n: number, releases: Pack[], limit = 40, max = 20) => ({
	season: n,
	releases,
	limit,
	max,
	score: 100,
	minSeeders: 10
});
const groups = (m: Map<number, Pack>) =>
	[...m].sort((a, b) => a[0] - b[0]).map(([n, r]) => `${n} ${r.releaseGroup}`);

Deno.test('season packs come from one group when it covers the series', () => {
	const seasons = [1, 2, 3].map((n) =>
		season(n, [
			pack(`Show.S0${n}.A`, 'Alpha', 15, 910),
			...(n < 3 ? [pack(`Show.S0${n}.B`, 'Beta', 12, 930)] : [])
		])
	);
	assertEquals(groups(pickSeasonPacks(seasons, [], 5)), ['1 Alpha', '2 Alpha', '3 Alpha']);
	// A match is never worth a clearly worse release.
	assertEquals(groups(pickSeasonPacks(seasons, [], 1)), ['1 Beta', '2 Beta', '3 Alpha']);
});

Deno.test('seasons that are kept decide which group the rest follow', () => {
	const both = (n: number) =>
		season(n, [pack(`Show.S0${n}.A`, 'Alpha', 15, 910), pack(`Show.S0${n}.B`, 'Beta', 12, 930)]);
	const kept = [
		{ season: 1, group: 'alpha' },
		{ season: 2, group: 'Alpha' }
	];
	assertEquals(groups(pickSeasonPacks([both(3), both(4)], kept, 5)), ['3 Alpha', '4 Alpha']);
});

Deno.test('one version of a group is used, and missing seasons use another group', () => {
	assertEquals(
		version('House (2004) S01 1080p BluRay x265-iVy'),
		version('House.S02.1080p.BluRay.x265-iVy.mkv')
	);
	const seasons = [
		season(1, [
			pack('House S01 Bluray EAC3 x265-iVy', 'iVy', 15),
			pack('House (2004) S01 10bit x265-iVy', 'iVy', 19, 920)
		]),
		season(2, [pack('House S02 Bluray EAC3 x265-iVy', 'iVy', 14)]),
		season(3, [pack('House S03 x265-Other', 'Other', 14)]),
		season(4, [pack('House S04 x265-iVy', 'iVy', 90)])
	];
	const out = pickSeasonPacks(seasons, [], 5);
	assertEquals(groups(out), ['1 iVy', '2 iVy', '3 Other']);
	assertEquals(out.get(1)?.title, 'House S01 Bluray EAC3 x265-iVy');
});

Deno.test('a series is replaced season by season without monitoring anything', () =>
	temp(async () => {
		db.exec('CREATE TABLE IF NOT EXISTS database_instances(id INTEGER)');
		const options = structuredClone({ ...s, guardFiles: true, saveGB: 10 });
		options.classification.tiers.tv_compact.profile = 1;
		save(1, options, {}, 0, true);
		const files = [1, 2, 3, 4, 5].flatMap((n) =>
			Array.from({ length: 10 }, (_, i) => ({
				id: n * 100 + i,
				seriesId: 24,
				seasonNumber: n,
				// Season 3 is small already and season 4 is still airing.
				size: n === 3 ? 0.7e9 : 4e9,
				quality: { quality: { id: 1, name: 'HD', resolution: 1080 } },
				customFormats: [],
				customFormatScore: 100,
				qualityCutoffNotMet: true,
				releaseGroup: n === 3 ? 'Alpha' : 'Big'
			}))
		) as SonarrEpisodeFile[];
		const series = {
			id: 24,
			title: 'Show',
			qualityProfileId: 1,
			runtime: 60,
			seasons: [0, 1, 2, 3, 4, 5].map((n) => ({
				seasonNumber: n,
				monitored: true,
				statistics: { nextAiring: n === 4 ? '2099-01-01T00:00:00Z' : undefined }
			}))
		} as unknown as SonarrSeries;
		const searched: string[] = [];
		const writes: [string, unknown][] = [];
		const server = Deno.serve(
			{ hostname: '127.0.0.1', port: 0, onListen: () => {} },
			async (req) => {
				const url = new URL(req.url);
				if (req.method !== 'GET') {
					writes.push([url.pathname, await req.json()]);
					return Response.json({});
				}
				if (url.pathname.endsWith('/blocklist')) return Response.json({ records: [] });
				const n = Number(url.searchParams.get('seasonNumber'));
				searched.push('S' + n);
				if (n === 5) return Response.json({ message: 'Object reference' }, { status: 500 });
				const release = (group: string, score: number, fullSeason = true) => ({
					...pack(`Show.S0${n}.${group}`, group, 9, score),
					guid: group + n,
					indexerId: 7,
					fullSeason,
					mappedSeriesId: 24,
					mappedSeasonNumber: n,
					customFormats: [],
					rejections: []
				});
				return Response.json([
					release('Alpha', 200),
					release(n === 1 ? 'Beta' : 'Gamma', 205),
					release('Single', 999, false),
					{ ...release('Wrong', 999), mappedSeriesId: 25 }
				]);
			}
		);
		const client = new SonarrClient('http://127.0.0.1:' + server.addr.port, 'fixture', {
			retries: 0
		});
		try {
			const control = controller(1, [profile])!;
			const out = await replaceSeasons(client, series, files, control);
			assertEquals(searched, ['S1', 'S2', 'S5']);
			assertEquals(out.errors.length, 1);
			assertEquals(
				writes,
				[1, 2].map((n) => ['/api/v3/release', { guid: 'Alpha' + n, indexerId: 7 }])
			);
			assertEquals(state(1, 'control:seasons', {}), { '24:1': 1, '24:2': 1 });
			// Too small a saving in total leaves the series alone.
			writes.length = 0;
			const strict = { ...control, saveGB: 500 };
			assertEquals((await replaceSeasons(client, series, files, strict)).grabbed, []);
			assertEquals(writes, []);
		} finally {
			client.close();
			await server.shutdown();
		}
	})
);

Deno.test('matching groups never leaves out a season that has an accepted pack', () => {
	let seed = 7;
	const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
	const names = ['Alpha', 'alpha', 'Beta', 'B-eta', '', null];
	for (let run = 0; run < 5000; run++) {
		const seasons = Array.from({ length: 1 + random(9) }, (_, i) =>
			season(
				i + 1,
				Array.from({ length: random(5) }, (_, j) => {
					const approved = random(3) > 0;
					return pack(
						`Show S0${i + 1} v${j}`,
						names[random(names.length)],
						1 + random(50),
						random(2000) - 500,
						{ approved, rejected: !approved, rejections: approved ? [] : ['Blocked'] }
					);
				})
			)
		);
		const out = pickSeasonPacks(seasons, [{ season: 99, group: names[random(6)] }], random(20));
		for (const s of seasons) {
			const usable = acceptable(s.releases, s);
			assertEquals(out.has(s.season), usable.length > 0);
			if (usable.length) assertEquals(usable.includes(out.get(s.season)!), true);
		}
	}
});

Deno.test('missing seasons come from one group, and the rest are left to Sonarr', async () => {
	const stats = (files: number, count = 10, more = {}) => ({
		monitored: true,
		statistics: { episodeFileCount: files, episodeCount: count, ...more }
	});
	const series = {
		id: 7,
		title: 'Show',
		statistics: { episodeFileCount: 13 },
		seasons: [
			{ seasonNumber: 0, ...stats(0) },
			{ seasonNumber: 1, ...stats(0) },
			{ seasonNumber: 2, ...stats(0) },
			{ seasonNumber: 3, ...stats(10) }, // complete
			{ seasonNumber: 4, ...stats(3) }, // some episodes missing
			{ seasonNumber: 5, ...stats(0), monitored: false },
			{ seasonNumber: 6, ...stats(0) }, // only single episodes exist
			{ seasonNumber: 7, ...stats(0) }, // nothing exists
			{ seasonNumber: 8, ...stats(0) }, // the search fails
			{ seasonNumber: 9, ...stats(0, 2, { nextAiring: '2027-01-01' }) }
		]
	} as unknown as SonarrSeries;
	const own = (n: number, more = {}) => ({
		fullSeason: true,
		mappedSeriesId: 7,
		mappedSeasonNumber: n,
		seeders: 1,
		quality: { quality: { resolution: 480 } },
		...more
	});
	const releases: Record<number, Pack[]> = {
		1: [pack('Show.S01.A', 'Alpha', 60, 900, own(1)), pack('Show.S01.B', 'Beta', 9, 910, own(1))],
		2: [
			pack('Show.S02.B', 'Beta', 9, 910, own(2)),
			pack('Show.S02.A', 'Alpha', 9, 990, own(2, { approved: false, rejected: true })),
			pack('Other.S02.A', 'Alpha', 9, 900, own(2, { mappedSeriesId: 8 }))
		],
		6: [pack('Show.S06E01.A', 'Alpha', 1, 900, own(6, { fullSeason: false }))],
		7: []
	};
	const calls: string[] = [];
	const client = {
		getReleases: (_: number, n: number) => {
			calls.push(`look ${n}`);
			return n === 8 ? Promise.reject(new Error('broken')) : Promise.resolve(releases[n]);
		},
		getEpisodeFiles: () => Promise.resolve([{ seasonNumber: 3, releaseGroup: 'Gamma' }]),
		grabRelease: (r: Pack) => Promise.resolve(calls.push(`grab ${r.title}`)),
		searchSeason: (_: number, n: number) => Promise.resolve(calls.push(`search ${n}`))
	} as unknown as SonarrClient;
	const out = await fillSeasons(client, series, 5);
	assertEquals(calls, [
		'look 1',
		'look 2',
		'look 6',
		'look 7',
		'look 8',
		'grab Show.S01.B',
		'grab Show.S02.B',
		'search 4',
		'search 6',
		'search 8',
		'search 9'
	]);
	assertEquals(out.errors, ['Show S8: broken']);
	assertEquals(
		out.grabbed.map((g) => g.season),
		[1, 2]
	);
	// A group already in the library is followed when it is about as good.
	releases[1].push(pack('Show.S01.G', 'Gamma', 9, 900, own(1)));
	releases[2].push(pack('Show.S02.G', 'Gamma', 9, 900, own(2)));
	const again = await fillSeasons(client, series, 5);
	assertEquals(
		again.grabbed.map((g) => g.release.releaseGroup),
		['Gamma', 'Gamma']
	);
});
