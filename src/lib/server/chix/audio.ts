// Replaces dubbed movies whose file turned out not to have the language the instance is limited
// to. Release names cannot be trusted for this, but Arr reads the audio tracks of every file.
import type { ArrInstance } from '$db/queries/arrInstances.ts';
import type { RadarrClient } from '$arr/clients/radarr.ts';
import type { RadarrMovie, RadarrRelease } from '$arr/types.ts';
import type { Settings } from '$shared/chix/settings.ts';
import { notBetter } from '$shared/chix/control.ts';
import { lacksAudio, spokenPattern } from '$shared/chix/language.ts';
import { day, history, put, state } from './store.ts';

const AUDIO = 'control:audio';
/** `file` is the file that lacks the language, `waiting` the release meant to replace it. */
type Case = { file: number; time: number; tried: string[]; waiting?: string };

/**
 * Titles made in the language are left alone: their files are often marked wrong, and a dub is
 * not what is missing.
 */
export const lacking = (m: RadarrMovie, language: string) =>
	m.hasFile &&
	!!m.originalLanguage &&
	m.originalLanguage.name !== language &&
	lacksAudio(m.movieFile?.mediaInfo?.audioLanguages, language);

/** Releases whose names point to spoken audio and that nothing but the current file stops. */
export function audioCandidates<
	T extends Pick<RadarrRelease, 'title' | 'seeders' | 'customFormatScore' | 'protocol'> & {
		approved: boolean;
		temporarilyRejected?: boolean;
		rejections?: string[];
	}
>(releases: T[], language: string, minSeeders: number, skip: Set<string>): T[] {
	const pattern = spokenPattern(language);
	if (!pattern) return [];
	const names = new RegExp(pattern, 'i');
	return releases
		.filter(
			(r) =>
				names.test(r.title) &&
				!skip.has(r.title) &&
				!r.temporarilyRejected &&
				(r.protocol === 'usenet' || (r.seeders ?? 0) >= Math.max(1, minSeeders)) &&
				(r.approved || (!!r.rejections?.length && r.rejections.every((x) => notBetter.test(x))))
		)
		.sort((a, b) => b.customFormatScore - a.customFormatScore);
}

export async function fixAudio(
	a: ArrInstance,
	c: RadarrClient,
	s: Settings,
	rows: RadarrMovie[],
	now = Date.now()
) {
	if (!spokenPattern(s.language)) return [];
	const out: string[] = [];
	const cases = state<Record<number, Case>>(a.id, AUDIO, {});
	const byId = new Map(rows.map((m) => [m.id, m]));
	for (const key of Object.keys(cases)) {
		const id = Number(key);
		const m = byId.get(id);
		// A movie without a file is waiting for the import, or is searched for as missing.
		if (!m || (m.hasFile && !lacking(m, s.language))) delete cases[id];
		else if (m.hasFile && m.movieFile!.id !== cases[id].file)
			// The replacement lacked the language too, so the next one may be tried at once.
			cases[id] = { file: m.movieFile!.id, time: 0, tried: cases[id].tried };
	}
	const wrong = rows.filter((m) => lacking(m, s.language));
	const queue =
		wrong.length || Object.keys(cases).length
			? await c.getQueue([
					...new Set([...wrong.map((m) => m.id), ...Object.keys(cases).map(Number)])
				])
			: [];
	// Something chosen by hand counts as the replacement, so nothing is downloaded twice.
	for (const m of wrong) {
		const item = queue.find((q) => q.movieId === m.id);
		if (item && !cases[m.id]?.waiting)
			cases[m.id] = {
				file: m.movieFile!.id,
				time: now,
				tried: [...new Set([...(cases[m.id]?.tried ?? []), item.title])],
				waiting: item.title
			};
	}
	const waiting = Object.entries(cases).filter(([, x]) => x.waiting);
	for (const [key, x] of waiting) {
		const m = byId.get(Number(key))!;
		const item = queue.find((q) => q.movieId === m.id);
		if (!item) {
			if (now - x.time > day) delete x.waiting;
			continue;
		}
		// The wrong file is kept until its replacement is downloaded and only waits for its place.
		const refused = item.statusMessages?.some((n) =>
			n.messages?.some((t) => /upgrade for existing/i.test(t))
		);
		if (!m.hasFile || item.trackedDownloadState !== 'importPending' || !refused) continue;
		await c.put('/api/v3/movie/editor', { movieIds: [m.id], monitored: true });
		await c.delete(`/api/v3/moviefile/${x.file}`);
		history(a.id, m, 'audio', 'applied', `Removed the file without ${s.language} audio`);
		out.push(`${m.title} · file without ${s.language} audio removed`);
	}
	const next = wrong.find((m) => {
		const x = cases[m.id];
		return !x || (!x.waiting && x.tried.length < s.maxTries && now - x.time >= s.retryDays * day);
	});
	if (next) {
		const x: Case = {
			file: next.movieFile!.id,
			time: now,
			tried: cases[next.id]?.tried ?? []
		};
		cases[next.id] = x;
		// Saved first: a failed call must never turn into repeated searches.
		put(a.id, AUDIO, cases);
		const skip = new Set([...x.tried, ...(await c.getBlockedTitles(next.id))]);
		const [best] = audioCandidates(
			(await c.getReleases(next.id)) as Parameters<typeof audioCandidates>[0] & RadarrRelease[],
			s.language,
			s.minSeeders,
			skip
		);
		if (best) {
			x.tried.push(best.title);
			x.waiting = best.title;
			put(a.id, AUDIO, cases);
			await c.grabRelease(best);
			history(a.id, next, 'audio', 'applied', best.title.slice(0, 500));
			out.push(`${next.title} · replacing, no ${s.language} audio`);
		} else history(a.id, next, 'audio', 'skipped', `No other release names ${s.language} audio`);
	}
	put(a.id, AUDIO, cases);
	return out;
}
