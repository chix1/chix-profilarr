import { assert, assertEquals, assertThrows } from '@std/assert';
import {
	assess,
	normalizedGB,
	type Release,
	limit,
	confirmImports
} from '$lib/server/chix/replacement.ts';
import { history } from '$lib/server/chix/store.ts';
import { db } from '$db/db.ts';
import { temp, movie, s, profile } from './fixture.ts';
const candidate: Release = {
	guid: 'fixture',
	indexerId: 3,
	title: 'Mock.2160p.AV1.HDR',
	size: 13e9,
	approved: true,
	rejected: false,
	temporarilyRejected: false,
	downloadAllowed: true,
	rejections: [],
	quality: { quality: { id: 6, resolution: 2160 } },
	customFormatScore: 2500,
	mappedMovieId: 10
};
Deno.test(
	'Storage criteria use decimal GB, runtime, codec and HDR, quality group and profile score',
	() => {
		assertEquals(normalizedGB(10e9, 1, 60, 120), 20);
		assertEquals(
			assess(movie, profile, candidate, {
				...s,
				codecs: 'av1,hevc',
				hdr: 'HDR',
				resolutions: '2160'
			}).saving,
			15e9
		);
		assertThrows(() => assess(movie, profile, candidate, { ...s, codecs: 'hevc' }));
		assertThrows(() => assess(movie, { ...profile, minUpgradeFormatScore: 3000 }, candidate, s));
		assertThrows(() => assess(movie, { ...profile, cutoffFormatScore: 0 }, candidate, s));
		assertThrows(() =>
			assess(
				movie,
				profile,
				{ ...candidate, quality: { quality: { id: 11, resolution: 2160 } } },
				s
			)
		);
		assertThrows(() => assess(movie, profile, candidate, { ...s, perMinutes: 240, maxGB: 15 }));
	}
);
Deno.test('Rejected, unknown and ambiguous candidates never pass on score alone', () => {
	for (const patch of [
		{ approved: false },
		{ rejections: ['Rejected'] },
		{ downloadAllowed: undefined },
		{ temporarilyRejected: true },
		{ mappedMovieId: 5 },
		{ size: 0 },
		{ size: NaN },
		{ edition: 'Extended' }
	])
		assertThrows(() => assess(movie, profile, { ...candidate, ...patch }, s));
});
Deno.test('Season pack compares aggregate to aggregate and limits to episode averages', () => {
	const episodes = [1, 2, 3, 4].map((n) => ({
		id: n,
		episodeNumber: n,
		episodeFileId: n,
		seriesId: 10,
		seasonNumber: 2,
		monitored: true,
		title: 'episode',
		hasFile: true
	}));
	const series = {
		...movie,
		episodes,
		files: episodes.map((e) => ({
			...movie.files[0],
			file: e.id,
			kind: 'series' as const,
			size: 3e9,
			episodes: [e],
			runtime: 45
		}))
	};
	const pack = {
		...candidate,
		fullSeason: true,
		mappedSeriesId: 10,
		mappedSeasonNumber: 2,
		mappedEpisodeNumbers: [1, 2, 3, 4],
		mappedEpisodeInfo: episodes,
		size: 6e9
	};
	const result = assess(series, profile, pack, { ...s, maxGB: 2, perMinutes: 45 }, 2);
	assertEquals(result.saving, 6e9);
	assertEquals(result.perEpisode, 1.5e9);
	assertThrows(() => assess(series, profile, { ...pack, mappedEpisodeNumbers: [1, 2] }, s, 2));
	for (const patch of [
		{ mappedEpisodeNumbers: [1, 2, 3, 4, 4] },
		{ mappedEpisodeInfo: undefined },
		{ mappedEpisodeInfo: [...episodes.slice(0, 3), { ...episodes[3], seasonNumber: 3 }] },
		{ mappedEpisodeInfo: [...episodes.slice(0, 3), { ...episodes[3], id: 99 }] },
		{ mappedEpisodeInfo: [...episodes.slice(0, 3), episodes[1]] }
	])
		assertThrows(() => assess(series, profile, { ...pack, ...patch }, s, 2));
	episodes[1].hasFile = false;
	assertThrows(() => assess(series, profile, pack, s, 2));
});
Deno.test(
	'A grab reserves a durable slot. Only matched imported files count towards actual savings',
	() =>
		temp(async () => {
			const offer = assess(movie, profile, candidate, s);
			history(1, movie, 'replacement', 'submitted', 'fixture', { payload: JSON.stringify(offer) });
			assert(limit(1, movie, s));
			const lib = { time: 1, items: [movie], profiles: [profile] };
			confirmImports(1, lib);
			assertEquals(
				db.queryFirst<{ saved: number | null }>('SELECT saved FROM chix_history')!.saved,
				null
			);
			confirmImports(1, {
				...lib,
				items: [
					{
						...movie,
						files: [{ ...movie.files[0], file: 31, scene: candidate.title, size: 12.5e9 }]
					}
				]
			});
			assertEquals(
				db.queryFirst<{ saved: number }>('SELECT saved FROM chix_history')!.saved,
				15.5e9
			);
		})
);
