import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { db } from '$db/db.ts';
import { SonarrClient } from '$arr/clients/sonarr.ts';
import { assign, preview } from '$lib/server/chix/profiles.ts';
import { RadarrClient } from '$arr/clients/radarr.ts';
import { protectedSearch } from '$lib/server/chix/protection.ts';
import { settings, save } from '$lib/server/chix/store.ts';
import { library } from '$lib/server/chix/library.ts';
import { replace, search } from '$lib/server/chix/replacement.ts';
import { profile, instance, s, temp } from './fixture.ts';
import { applySanitize } from '$utils/backup/sanitize.ts';
import { runMigrations } from '$db/migrations.ts';
import { dashboard } from '$lib/server/chix/dashboard.ts';

Deno.test(
	'Mock interactive search and grab recheck the selected release and block unverified backups',
	() =>
		temp(async (dir) => {
			let grabs = 0,
				rejected = false;
			const server = Deno.serve(
				{ hostname: '127.0.0.1', port: 0, onListen: () => {} },
				async (req) => {
					const path = new URL(req.url).pathname.slice('/api/v3/'.length);
					const json = Response.json;
					if (path === 'movie/10')
						return json({
							id: 10,
							title: 'Fixture',
							qualityProfileId: 1,
							tmdbId: 20,
							hasFile: true,
							monitored: true
						});
					if (path === 'moviefile')
						return json([
							{
								id: 1,
								movieId: 10,
								size: 28e9,
								quality: { quality: { id: 5 } },
								customFormats: [],
								path: '/data/media/file.mkv'
							}
						]);
					if (path === 'qualityprofile') return json([profile]);
					if (path === 'queue') return json({ records: [], totalRecords: 0 });
					if (path === 'release' && req.method === 'POST') {
						assertEquals(await req.json(), { guid: 'release', indexerId: 5 });
						grabs++;
						return json({});
					}
					if (path === 'release')
						return json([
							{
								title: 'Film',
								quality: { quality: { id: 6 } },
								size: 12e9,
								mappedMovieId: 10,
								customFormatScore: 500,
								approved: true,
								rejected,
								temporarilyRejected: false,
								downloadAllowed: true,
								rejections: [],
								indexerId: 5,
								guid: 'release'
							}
						]);
					return json([]);
				}
			);
			const client = new RadarrClient('http://127.0.0.1:' + server.addr.port, 'fixture', {
				retries: 0
			});
			const media = Deno.env.get('CHIX_MEDIA_ROOT'),
				backup = Deno.env.get('CHIX_BACKUP_ROOT');
			Deno.env.set('CHIX_MEDIA_ROOT', dir);
			Deno.env.set('CHIX_BACKUP_ROOT', dir);
			try {
				const opts = { ...s, replace: true, protect: true };
				save(1, opts, {}, 0, true);
				const lib = await library(instance, client, opts, true, 10);
				const { offers } = await search(1, client, lib.items[0], profile, opts);
				const token = offers[0].offer.token;
				assertEquals(grabs, 0);
				await assertRejects(() => protectedSearch(instance, client, [10], async () => grabs++));
				await assertRejects(() => replace(instance, client, opts, 10, undefined, token));
				assertEquals(grabs, 0);
				rejected = true;
				await assertRejects(() =>
					replace(instance, client, { ...opts, protect: false }, 10, undefined, token)
				);
				assertEquals(grabs, 0);
				rejected = false;
				assert(await replace(instance, client, { ...opts, protect: false }, 10, undefined, token));
				await assertRejects(() =>
					replace(instance, client, { ...opts, protect: false }, 10, undefined, token)
				);
				assertEquals(grabs, 1);
			} finally {
				client.close();
				await server.shutdown();
				if (media) Deno.env.set('CHIX_MEDIA_ROOT', media);
				else Deno.env.delete('CHIX_MEDIA_ROOT');
				if (backup) Deno.env.set('CHIX_BACKUP_ROOT', backup);
				else Deno.env.delete('CHIX_BACKUP_ROOT');
			}
		})
);
Deno.test(
	'Sonarr assigns one series-wide profile and inspects a season without submitting a grab',
	() =>
		temp(async () => {
			const tv = { ...instance, type: 'sonarr' as const };
			const options = { ...s, fallback: 2 };
			const episodes = [1, 2].map((n) => ({
				id: 40 + n,
				episodeNumber: n,
				episodeFileId: 30 + n,
				seasonNumber: 1,
				seriesId: 10,
				monitored: true,
				hasFile: true
			}));
			const files = episodes.map((e) => ({
				id: e.episodeFileId,
				seriesId: 10,
				path: '/data/media/Test/S01E0' + e.episodeNumber + '.mkv',
				customFormats: [{ id: 7, name: 'Compact' }],
				quality: { quality: { id: 5 } },
				size: 4e9
			}));
			const profiles = [
				profile,
				{ ...profile, id: 2, name: 'Economy', formatItems: [{ format: 7, score: 400 }] }
			];
			let current = 1;
			const writes: unknown[] = [];
			const server = Deno.serve(
				{ hostname: '127.0.0.1', port: 0, onListen: () => {} },
				async (req) => {
					const url = new URL(req.url);
					const path = url.pathname.slice('/api/v3/'.length);
					const json = Response.json;
					if (req.method !== 'GET') {
						const body = await req.json();
						writes.push([req.method, path, body]);
						if (path === 'series/editor') current = body.qualityProfileId;
						return json([]);
					}
					const series = {
						id: 10,
						title: 'Test series',
						tvdbId: 20,
						qualityProfileId: current,
						runtime: 45,
						monitored: true,
						statistics: { episodeFileCount: 2 }
					};
					if (path === 'qualityprofile') return json(profiles);
					if (path === 'series/10') return json(series);
					if (path === 'series') return json([series]);
					if (path === 'episodefile') return json(files);
					if (path === 'episode') return json(episodes);
					if (
						path === 'release' &&
						url.searchParams.get('seriesId') === '10' &&
						url.searchParams.get('seasonNumber') === '1'
					)
						return json([
							{
								title: 'Test.S01',
								guid: 'pack',
								indexerId: 3,
								approved: true,
								downloadAllowed: true,
								rejected: false,
								temporarilyRejected: false,
								rejections: [],
								quality: { quality: { id: 5, resolution: 1080 } },
								customFormatScore: 500,
								size: 3e9,
								fullSeason: true,
								mappedSeriesId: 10,
								mappedSeasonNumber: 1,
								mappedEpisodeNumbers: [1, 2],
								mappedEpisodeInfo: episodes
							}
						]);
					return json([]);
				}
			);
			const client = new SonarrClient('http://127.0.0.1:' + server.addr.port, 'fixture', {
				retries: 0
			});
			try {
				const lib = await library(tv, client, options, true);
				const proposals = preview(1, lib, options);
				assertEquals(proposals[0].target, 2);
				assertEquals(writes, []);
				await assign(tv, client, options, lib, proposals);
				const refreshed = await library(tv, client, options, true, 10);
				assertEquals(refreshed.items[0].current, 2);
				assertEquals(refreshed.items[0].facts.score, 400);
				const result = await search(
					1,
					client,
					refreshed.items[0],
					refreshed.profiles[1],
					options,
					1
				);
				assertEquals(result.offers[0].offer.saving, 5e9);
				assertEquals(writes, [['PUT', 'series/editor', { seriesIds: [10], qualityProfileId: 2 }]]);
			} finally {
				client.close();
				await server.shutdown();
			}
		})
);
Deno.test(
	'Optional credentials stay out of responses and sanitized exports, URL changes require new keys',
	() =>
		temp(async () => {
			await runMigrations();
			const testKey = crypto.randomUUID();
			save(1, { ...s, bazarrUrl: 'http://bazarr.invalid' }, { bazarr: testKey }, 0, true);
			assert(!JSON.stringify(dashboard(1)).includes(testKey));
			assertThrows(() => save(1, { ...s, bazarrUrl: 'http://example.invalid' }, {}, 1, true));
			assertEquals(settings(1).secrets.bazarr, testKey);
			applySanitize(db.getDatabase());
			assertEquals(db.query("SELECT name FROM sqlite_master WHERE name LIKE 'chix_%'"), []);
		}, true)
);
