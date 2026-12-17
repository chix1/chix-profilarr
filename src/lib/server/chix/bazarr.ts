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
