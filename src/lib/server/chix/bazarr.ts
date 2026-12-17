import { relative } from 'node:path';
import type { Settings } from '$shared/chix/settings.ts';
import { ensure, Problem } from './store.ts';
import type { Media } from './library.ts';
import type { Track, Roots } from './files.ts';

export class Bazarr {
	constructor(
		private s: Settings,
		private key: string,
		private request = fetch
	) {}
	private async call(path: string, params?: Record<string, string>) {
		ensure(this.s.bazarrUrl && this.key, 'Configure Bazarr URL and API key.');
		const res = await this.request(this.s.bazarrUrl.replace(/\/$/, '') + '/api/' + path, {
			method: params ? 'PATCH' : 'GET',
			headers: { 'X-API-KEY': this.key },
			body: params ? new URLSearchParams(params) : undefined,
			redirect: 'error',
			signal: AbortSignal.timeout(90000)
		});
		if (!res.ok)
			throw new Problem(
				`Bazarr HTTP ${res.status}. Check indexed paths, credentials and API version.`
			);
		return res;
	}
	async test() {
		const response = await this.call('system/status');
		ensure((await response.json())?.data, 'Invalid Bazarr response.');
	}
	async scan(m: Media, search = false) {
		const movie = m.kind === 'movie';
		const res = await this.call(movie ? 'movies' : 'series', {
			action: search ? 'search-missing' : 'scan-disk',
			[movie ? 'radarrid' : 'seriesid']: String(m.item)
		});
		await res.body?.cancel();
	}
	// The subtitle tool accepts paths indexed elsewhere in the library. Verify
	// that this particular movie/episode points to the new video and track.
	async indexed(m: Media, r: Roots, video: string, subtitle: string) {
		const movie = m.kind === 'movie';
		ensure(movie || m.episodes.length === 1, 'Multi-episode sync requires review.');
		const key = movie ? m.item : m.episodes[0].id;
		const endpoint = movie ? 'movies?radarrid[]=' : 'episodes?episodeid[]=';
		const target = (file: string) =>
			this.s.bazarrRoot.replace(/\/$/, '') + '/' + relative(r.media, file).replaceAll('\\', '/');
		const response = await this.call(endpoint + key);
		const { data } = await response.json();
		ensure(Array.isArray(data) && data.length === 1, 'Bazarr has not indexed this item.');
		const row = data[0];
		ensure(
			movie
				? row.radarrId === m.item && (!row.imdbId || !m.imdb || row.imdbId === m.imdb)
				: row.sonarrSeriesId === m.item &&
						row.sonarrEpisodeId === key &&
						row.season === m.episodes[0].seasonNumber &&
						row.episode === m.episodes[0].episodeNumber,
			'Bazarr identity mismatch.'
		);
		ensure(
			row.path === target(video),
			'Bazarr still points to a different media file. Refresh it and check the mapping.'
		);
		ensure(
			Array.isArray(row.subtitles) &&
				row.subtitles.some((sub: { path?: string }) => sub.path === target(subtitle)),
			'Restored track not indexed by Bazarr. Check the mapped path.'
		);
	}
	async sync(m: Media, r: Roots, path: string, t: Track) {
		ensure(m.kind === 'movie' || m.episodes.length === 1, 'Multi-episode sync requires review.');
		const mapped =
			this.s.bazarrRoot.replace(/\/$/, '') + '/' + relative(r.media, path).replaceAll('\\', '/');
		const res = await this.call('subtitles', {
			action: 'sync',
			type: m.kind === 'movie' ? 'movie' : 'episode',
			id: String(m.kind === 'movie' ? m.item : m.episodes[0].id),
			language: t.language,
			path: mapped,
			hi: t.flags.includes('.hi') ? 'True' : 'False',
			forced: t.flags.includes('.forced') ? 'True' : 'False',
			...(this.s.audio ? { reference: 'a:0' } : {})
		});
		await res.body?.cancel();
	}
}
