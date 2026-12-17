import { assert, assertEquals, assertRejects } from '@std/assert';
import { join } from 'node:path';
import { db } from '$db/db.ts';
import { temp, movie, s, profile } from './fixture.ts';
import { normalize, type Media } from '$lib/server/chix/library.ts';
import { identify, mediaPath, objectPath, verify } from '$lib/server/chix/files.ts';
import {
	backup,
	versions,
	restore,
	reconcile,
	preflight,
	eligible,
	prune
} from '$lib/server/chix/subtitles.ts';
import { state, put } from '$lib/server/chix/store.ts';
import { recordEvent } from '$lib/server/chix/protection.ts';
import { Bazarr } from '$lib/server/chix/bazarr.ts';
const opts = { ...s, protect: true, autoRestore: true, settleSeconds: 30 };
async function setup(dir: string) {
	const r = { media: join(dir, 'media'), backup: join(dir, 'backup') };
	await Deno.mkdir(r.media);
	await Deno.mkdir(r.backup);
	const f: Media = { ...movie.files[0], size: 5 };
	await Deno.writeTextFile(join(r.media, 'Movie.mkv'), 'video');
	const path = join(r.media, 'Movie.swe.forced.sdh.srt');
	await Deno.writeTextFile(path, 'original');
	return { r, f, path };
}
Deno.test('Duplicate import webhooks survive restart', () =>
	temp(async () => {
		assert(recordEvent(1, 10, 'download:20'));
		db.close();
		await db.initialize();
		assert(!recordEvent(1, 10, 'download:20'));
		assert(recordEvent(2, 10, 'download:20'));
	})
);
Deno.test('Subtitle language and forced / HI categories', () => {
	assertEquals(identify('.swe.forced.sdh'), { language: 'sv', flags: '.forced.hi' });
	assertEquals(identify('.eng'), { language: 'en', flags: '' });
	assertEquals(identify('.sv-SE.hi'), { language: 'sv', flags: '.hi' });
	assertEquals(identify(''), { language: 'und', flags: '' });
});
Deno.test('Version history, checksum deduplication, explicit retention and corrupt preflight', () =>
	temp(async (dir) => {
		const { r, f, path } = await setup(dir);
		await backup(1, s, r, f);
		await backup(1, s, r, f);
		assertEquals(versions(1, f.identity).length, 1);
		await Deno.writeTextFile(path, 'edit');
		await backup(1, s, r, f);
		await Deno.writeTextFile(path, 'original');
		await backup(1, s, r, f);
		const rows = versions(1, f.identity);
		assertEquals(rows.length, 3);
		assertEquals(rows[0].digest, rows[2].digest);
		assertEquals(await prune(1, { ...s, keep: 1 }, r), 2);
		await verify(r, rows[0].digest);
		await Deno.writeTextFile(await objectPath(r, rows[0].digest), 'corrupted');
		await assertRejects(() => preflight(1, opts, r, { ...movie, files: [f] }));
	})
);
Deno.test('Rename, restart, duplicate reconciliation, failed Bazarr sync and non-overwrite', () =>
	temp(async (dir) => {
		const { r, f, path } = await setup(dir);
		await backup(1, s, r, f);
		const v = versions(1, f.identity)[0];
		await Deno.remove(path);
		await Deno.rename(join(r.media, 'Movie.mkv'), join(r.media, 'New.mkv'));
		const next = { ...f, path: '/data/media/New.mkv', file: 35 };
		const dest = join(r.media, 'New.sv.forced.hi.srt');
		const calls: string[] = [];
		const baz = new Bazarr(
			{ ...s, bazarrUrl: 'http://bazarr.invalid' },
			'fixture',
			async (url, init) => {
				calls.push(String(url));
				if (init?.method === 'GET')
					return Response.json({
						data: [
							{
								radarrId: 10,
								path: next.path,
								subtitles: [{ path: '/data/media/New.sv.forced.hi.srt' }]
							}
						]
					});
				assertEquals(init?.method, 'PATCH');
				return new Response(null, { status: calls.length === 1 ? 204 : 503 });
			}
		);
		await reconcile(1, opts, r, next, baz, async () => []);
		db.close();
		await db.initialize();
		db.execute('UPDATE chix_media SET since=0');
		await reconcile(1, opts, r, next, baz, async () => []);
		await reconcile(1, opts, r, next, baz, async () => []);
		assertEquals(calls, [
			'http://bazarr.invalid/api/movies',
			'http://bazarr.invalid/api/movies?radarrid[]=10',
			'http://bazarr.invalid/api/subtitles'
		]);
		assertEquals(await Deno.readTextFile(dest), 'original');
		assertEquals(
			db.query("SELECT id FROM chix_history WHERE kind='sync' AND status='review'").length,
			1
		);
		await Deno.writeTextFile(dest, 'new');
		await assertRejects(() => restore(1, opts, r, next, v, undefined, true, []));
		assertEquals(await Deno.readTextFile(dest), 'new');
		assertEquals(new TextDecoder().decode(await verify(r, v.digest)), 'original');
		await assertRejects(() =>
			restore(1, opts, r, { ...next, edition: 'Extended' }, v, undefined, true, [])
		);
	})
);
Deno.test(
	'An unassociated sidecar blocks a protected search while matching tracks can still be archived',
	() =>
		temp(async (dir) => {
			const { r, f } = await setup(dir);
			await Deno.writeTextFile(join(r.media, 'unrelated.srt'), 'other');
			assertEquals(await backup(1, s, r, f), 1);
			await assertRejects(
				() => preflight(1, opts, r, { ...movie, files: [f] }),
				Error,
				'Unassociated subtitle'
			);
		})
);
Deno.test(
	'Delayed Bazarr indexing survives a restart and sync runs once only for a matching file',
	() =>
		temp(async (dir) => {
			const { r, f, path } = await setup(dir);
			await backup(1, s, r, f);
			const v = versions(1, f.identity)[0];
			await Deno.remove(path);
			await Deno.rename(join(r.media, 'Movie.mkv'), join(r.media, 'New.mkv'));
			const next = { ...f, path: '/data/media/New.mkv', file: 35 };
			await backup(1, opts, r, next);
			let indexed = false,
				syncs = 0;
			const baz = new Bazarr(
				{ ...opts, bazarrUrl: 'http://bazarr.invalid' },
				'fixture',
				async (url, init) => {
					if (init?.method === 'GET')
						return Response.json({
							data: [
								{
									radarrId: 10,
									path: indexed ? next.path : f.path,
									subtitles: [{ path: '/data/media/New.sv.forced.hi.srt' }]
								}
							]
						});
					if (String(url).endsWith('/subtitles')) syncs++;
					return new Response(null, { status: 204 });
				}
			);
			await restore(1, opts, r, next, v, baz, true, []);
			assertEquals(syncs, 0);
			db.close();
			await db.initialize();
			const key = 'sync:' + f.identity;
			const queue = state<{ runAt: number }[]>(1, key, []);
			assert(queue.length === 1 && queue[0].runAt > Date.now());
			indexed = true;
			queue[0].runAt = 0;
			put(1, key, queue);
			await reconcile(1, opts, r, next, baz, async () => []);
			await reconcile(1, opts, r, next, baz, async () => []);
			assertEquals(syncs, 1);
			assertEquals(state(1, key, []), []);
		})
);
Deno.test('English embedded policy separates forced and manually corrected tracks', () =>
	temp(async (dir) => {
		const { r, f } = await setup(dir);
		await backup(1, s, r, f);
		const v = { ...versions(1, f.identity)[0], language: 'en', flags: '' };
		assert(!eligible(s, v, [v]));
		assert(eligible(s, v, [{ ...v, flags: '.forced' }]));
		assert(eligible({ ...s, english: 'manual' }, { ...v, pinned: 1, origin: 'manual' }, [v]));
	})
);
Deno.test('Paired files restore together under new movie name', () =>
	temp(async (dir) => {
		const { r, f } = await setup(dir);
		for (const ext of ['sub', 'idx'])
			await Deno.writeTextFile(join(r.media, 'Movie.en.' + ext), ext);
		await backup(1, s, r, f);
		const v = versions(1, f.identity).find((v) => v.ext === '.idx')!;
		await Deno.writeTextFile(join(r.media, 'Second.mkv'), 'video');
		await restore(
			1,
			opts,
			r,
			{ ...f, path: '/data/media/Second.mkv', file: 66 },
			v,
			undefined,
			true,
			[]
		);
		assertEquals(await Deno.readTextFile(join(r.media, 'Second.en.sub')), 'sub');
		assertEquals(await Deno.readTextFile(join(r.media, 'Second.en.idx')), 'idx');
	})
);
Deno.test('Multi-episode identity includes series, season and every episode', () => {
	const episodes = [4, 3].map((episodeNumber) => ({
		id: episodeNumber,
		episodeNumber,
		episodeFileId: 44,
		seriesId: 2,
		seasonNumber: 1,
		monitored: true,
		title: 'episode',
		hasFile: true
	}));
	const t = normalize(
		{ type: 'sonarr', name: 'tv' },
		{
			id: 2,
			title: 'Test',
			tvdbId: 123,
			qualityProfileId: 1,
			monitored: true,
			seasons: [],
			runtime: 45
		},
		profile,
		new Map(),
		[
			{
				id: 44,
				seriesId: 2,
				seasonNumber: 1,
				size: 2e9,
				quality: { quality: { id: 5, name: 'HD' } },
				customFormats: [],
				customFormatScore: 0,
				qualityCutoffNotMet: false
			}
		],
		episodes
	);
	assertEquals(t.files[0].identity, '2:tvdb:123:S1E3+S1E4');
	assertEquals(t.facts.averageEpisodeGB, 1);
});
Deno.test('Traversal, symlink escape, video size drift and invalid checksums fail closed', () =>
	temp(async (dir) => {
		const { r, f } = await setup(dir);
		for (const path of [
			'/data/media/../Movie.mkv',
			'/etc/passwd',
			'/data/media2/Movie.mkv',
			'/data/media/..\\Movie.mkv'
		])
			await assertRejects(() => mediaPath(r, s, { ...f, path }));
		await assertRejects(() => mediaPath(r, s, { ...f, size: 1 }));
		await assertRejects(() => verify(r, '../secret'));
		if (Deno.build.os !== 'windows') {
			await Deno.symlink(r.backup, join(r.media, 'escape'));
			await Deno.writeTextFile(join(r.backup, 'a.mkv'), 'video');
			await assertRejects(() => mediaPath(r, s, { ...f, path: '/data/media/escape/a.mkv' }));
		}
	})
);
