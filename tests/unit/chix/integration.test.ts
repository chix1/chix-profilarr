import { assert, assertEquals, assertThrows } from '@std/assert';
import { db } from '$db/db.ts';
import { SonarrClient } from '$arr/clients/sonarr.ts';
import { assign, preview } from '$lib/server/chix/profiles.ts';
import { settings, save } from '$lib/server/chix/store.ts';
import { library } from '$lib/server/chix/library.ts';
import { profile, instance, s, temp } from './fixture.ts';
import { applySanitize } from '$utils/backup/sanitize.ts';
import { runMigrations } from '$db/migrations.ts';
import { dashboard } from '$lib/server/chix/dashboard.ts';
import { validate } from '$shared/chix/settings.ts';

Deno.test('Sonarr assigns one series-wide profile through the editor', () =>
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
			const url = 'http://tautulli.invalid';
			save(1, { ...s, tautulliUrl: url, tautulliSection: 1 }, { tautulli: testKey }, 0, true);
			assert(!JSON.stringify(dashboard(1)).includes(testKey));
			assertThrows(() =>
				save(1, { ...s, tautulliUrl: 'http://example.invalid', tautulliSection: 1 }, {}, 1, true)
			);
			assertEquals(settings(1).secrets.tautulli, testKey);
			// Settings of removed features are dropped when an older configuration is loaded.
			db.execute(
				'UPDATE chix_settings SET config=? WHERE instance=1',
				JSON.stringify({
					...s,
					protect: true,
					bazarrUrl: 'http://bazarr.invalid',
					autoReplace: true
				})
			);
			assert(!('protect' in settings(1).config));
			assert(validate(settings(1).config));
			applySanitize(db.getDatabase());
			assertEquals(db.query("SELECT name FROM sqlite_master WHERE name LIKE 'chix_%'"), []);
		}, true)
);
