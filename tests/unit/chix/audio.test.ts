import { assertEquals } from '@std/assert';
import { audioCandidates, fixAudio, lacking } from '$lib/server/chix/audio.ts';
import { state } from '$lib/server/chix/store.ts';
import { RadarrClient } from '$arr/clients/radarr.ts';
import type { RadarrMovie } from '$arr/types.ts';
import { instance, s, temp } from './fixture.ts';

const day = 86400000;
const set = { ...s, language: 'Swedish', checkAudio: true, minSeeders: 2 };
const movie = (id: number, audio: string, original = 'English', file = id * 10) =>
	({
		id,
		title: 'M' + id,
		hasFile: true,
		originalLanguage: { id: 1, name: original },
		movieFile: { id: file, movieId: id, mediaInfo: { audioLanguages: audio } }
	}) as unknown as RadarrMovie;
const release = (title: string, extra = {}) => ({
	guid: title,
	indexerId: 1,
	title,
	size: 5e9,
	seeders: 9,
	protocol: 'torrent',
	customFormatScore: 1,
	approved: false,
	rejections: ['Existing file on disk has a equal or higher Custom Format score: 1'],
	...extra
});

Deno.test('only marked dubs without the language are wrong', () => {
	assertEquals(
		[movie(1, 'eng'), movie(2, 'eng/swe'), movie(3, 'und'), movie(4, 'eng', 'Swedish')].map((m) =>
			lacking(m, 'Swedish')
		),
		[true, false, false, false]
	);
});
Deno.test('replacements must name the audio and be stopped by nothing else', () => {
	const pick = audioCandidates(
		[
			release('F.NORDiC.1080p-A', { customFormatScore: 99 }),
			release('F.NORDiC.ENG.1080p-B', { customFormatScore: 5 }),
			release('F.SWEDiSH.1080p-C', { customFormatScore: 7 }),
			release('F.NORDiC.ENG.1080p-D', { seeders: 1 }),
			release('F.NORDiC.ENG.2160p-E', { rejections: ['9 GB is larger than maximum allowed'] }),
			release('F.NORDiC.ENG.1080p-F', { customFormatScore: 50 })
		] as never[],
		'Swedish',
		2,
		new Set(['F.NORDiC.ENG.1080p-F'])
	) as { title: string }[];
	assertEquals(
		pick.map((r) => r.title),
		['F.SWEDiSH.1080p-C', 'F.NORDiC.ENG.1080p-B']
	);
});
Deno.test('the wrong file is kept until the new one is downloaded', () =>
	temp(async () => {
		const calls: string[] = [];
		let queue: unknown[] = [];
		const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (r) => {
			const path = new URL(r.url).pathname.replace('/api/v3/', '');
			if (r.method !== 'GET') {
				const text = await r.text();
				calls.push(`${r.method} ${path} ${text && (JSON.parse(text).guid ?? '')}`.trim());
				return Response.json({});
			}
			if (path === 'queue') return Response.json({ records: queue });
			if (path === 'release')
				return Response.json([release('M1.NORDiC.ENG.1080p-A'), release('M1.NORDiC.ENG.1080p-B')]);
			return Response.json([]);
		});
		const c = new RadarrClient(`http://127.0.0.1:${server.addr.port}`, 'x');
		try {
			const run = (m: RadarrMovie, at: number) => fixAudio(instance, c, set, [m], at);
			const now = Date.now();
			await run(movie(1, 'eng'), now);
			assertEquals(calls, ['POST release M1.NORDiC.ENG.1080p-A']);
			// Still downloading, and then stopped for another reason: nothing is touched.
			const item = { movieId: 1, title: 'x', status: 'downloading' };
			for (const extra of [
				{ trackedDownloadState: 'downloading' },
				{ trackedDownloadState: 'importPending', statusMessages: [{ messages: ['Sample'] }] }
			]) {
				queue = [{ ...item, ...extra }];
				await run(movie(1, 'eng'), now + 1000);
			}
			assertEquals(calls.length, 1);
			queue = [
				{
					...item,
					trackedDownloadState: 'importPending',
					statusMessages: [
						{ messages: ['Not a Custom Format upgrade for existing movie file(s). New: ...'] }
					]
				}
			];
			await run(movie(1, 'eng'), now + 2000);
			assertEquals(calls.slice(1), ['PUT movie/editor', 'DELETE moviefile/10']);
			// The new file is wrong as well: the other release is tried, never the same one again.
			queue = [];
			await run(movie(1, 'eng', 'English', 11), now + 3000);
			assertEquals(calls.slice(3), ['POST release M1.NORDiC.ENG.1080p-B']);
			// Another movie already has a replacement in the queue, chosen by hand.
			queue = [{ movieId: 2, title: 'M2.NORDiC.ENG', trackedDownloadState: 'downloading' }];
			await run(movie(2, 'eng'), now + 3500);
			assertEquals(calls.length, 4);
			// Right in the end, so the case is closed.
			await run(movie(1, 'eng/swe', 'English', 12), now + 4 * day);
			await run(movie(2, 'eng/swe', 'English', 21), now + 4 * day);
			assertEquals(state(1, 'control:audio', null), {});
			assertEquals(calls.length, 4);
		} finally {
			c.close();
			await server.shutdown();
		}
	})
);
