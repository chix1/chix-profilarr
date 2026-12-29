import type { TierKey } from './classification.ts';

export const year = 365 * 86400000;
/** A profile decision. It is reviewed once when `due` passes; 0 means it is final. */
export type Decision = { target: number; time: number; due: number };
export type Limits = { savePercent: number; saveGB: number; growCinematic?: boolean };

export const decisionClosed = (d: Decision | undefined, now = Date.now()) =>
	!!d && (d.due === 0 || now < d.due);

/** One year after the premiere, or a year from now when no premiere is known. */
export function decisionDue(released: unknown, now = Date.now()) {
	const premiere = typeof released === 'string' ? Date.parse(released) : NaN;
	const due = (Number.isFinite(premiere) ? premiere : now) + year;
	return due <= now ? 0 : due;
}

export const requiredSaving = (sizeGB: number, s: Limits) =>
	Math.max((sizeGB * s.savePercent) / 100, s.saveGB);

/**
 * Largest acceptable replacement in decimal GB. Only Cinematic movies may grow, when that is
 * allowed. Every other replacement must save the required amount.
 */
export function maxReplacementGB(sizeGB: number, s: Limits, tier?: TierKey): number {
	if (tier === 'movie_cinematic' && s.growCinematic) return Infinity;
	return sizeGB - requiredSaving(sizeGB, s);
}

/** Skips a search that could not save enough even when the tier's target size is found. */
export function worthSearching(
	sizeGB: number,
	hours: number,
	targetGBPerHour: number | undefined,
	s: Limits,
	tier?: TierKey
) {
	if (!targetGBPerHour || !(hours > 0)) return sizeGB > requiredSaving(sizeGB, s);
	return targetGBPerHour * hours <= maxReplacementGB(sizeGB, s, tier);
}

export type Missing = { id: number; votes: number };
/**
 * Missing titles to search for in this check. The daily number is spread evenly, titles never
 * searched for come first, and the best known of them before the rest.
 */
export function nextMissing<T extends Missing>(
	titles: T[],
	searched: Record<number, number>,
	s: { missingPerDay: number; missingDays: number },
	now = Date.now()
): T[] {
	if (!s.missingPerDay) return [];
	const times = Object.values(searched);
	const gap = 86400000 / s.missingPerDay;
	// The checks never land exactly on time, so almost a full gap counts as one.
	const due = times.length ? Math.floor((now - Math.max(...times)) / gap + 0.1) : 1;
	const left = s.missingPerDay - times.filter((t) => now - t < 86400000).length;
	const count = Math.min(5, due, left);
	if (count < 1) return [];
	return titles
		.filter((t) => now - (searched[t.id] ?? 0) >= s.missingDays * 86400000)
		.sort((a, b) => (searched[a.id] ?? 0) - (searched[b.id] ?? 0) || b.votes - a.votes)
		.slice(0, count);
}

export type Candidate = {
	title?: string;
	size: number;
	approved: boolean;
	rejected: boolean;
	temporarilyRejected?: boolean;
	releaseWeight?: number;
	customFormatScore?: number;
	rejections?: string[];
	seeders?: number | null;
	protocol?: string;
	quality?: { quality: { resolution?: number } };
};
export type Choice = {
	/** Hard limit in GB: the required saving and the movie size limit. */
	limit: number;
	/** The tier's own limit in GB. */
	max: number;
	/** Score of the current file. */
	score: number;
	/** Resolution of the current file. */
	resolution?: number;
	minSeeders: number;
	/** Titles on Arr's blocklist. Arr skips that check for releases it rejects earlier. */
	blocked?: Set<string>;
};
/** Arr refuses these only because the current file is already good enough. */
export const notBetter =
	/meets cutoff|within Custom Format score increment|equal or higher Custom Format score/i;
/** Not the movie or series itself. */
const notTheTitle = /rifftrax|\bcommentary\b|\bfan[ ._-]?edit\b/i;

const gb = (r: Candidate) => r.size / 1e9;

/**
 * Every release that may replace the current file. All of these must hold:
 *  - the profile accepts it, and it scores at least as much as the current file
 *  - it is within the tier's Max and saves enough
 *  - it has enough seeders
 *  - it does not go below 1080p, unless the current file is below that too
 */
export function acceptable<T extends Candidate>(releases: T[], c: Choice): T[] {
	const lowest = Math.min(1080, c.resolution || 1080);
	return releases.filter((r) => {
		if (!(r.size > 0) || r.temporarilyRejected || gb(r) > c.limit || gb(r) > c.max) return false;
		if (r.protocol !== 'usenet' && (r.seeders ?? 0) < c.minSeeders) return false;
		if ((r.quality?.quality.resolution ?? lowest) < lowest) return false;
		if (notTheTitle.test(r.title ?? '')) return false;
		if (r.approved && !r.rejected) return true;
		// Without a required saving the file may grow, so only Arr's own choices count.
		return (
			Number.isFinite(c.limit) &&
			!!r.rejections?.length &&
			r.rejections.every((x) => notBetter.test(x)) &&
			(r.customFormatScore ?? -Infinity) >= c.score &&
			!c.blocked?.has(r.title ?? '')
		);
	});
}

/** The best of them: Arr's own choice first, then the highest score. */
export function pickRelease<T extends Candidate>(releases: T[], c: Choice): T | undefined {
	const refused = (r: T) => Number(!r.approved || r.rejected);
	return acceptable(releases, c).sort(
		(a, b) =>
			refused(a) - refused(b) ||
			(refused(a) ? (b.customFormatScore ?? 0) - (a.customFormatScore ?? 0) : 0) ||
			(a.releaseWeight ?? 0) - (b.releaseWeight ?? 0)
	)[0];
}
