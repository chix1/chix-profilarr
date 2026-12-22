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

const is4k = (tier?: TierKey) =>
	tier === 'movie_cinematic' || tier === 'movie_premium' || tier === 'tv_cinematic';

/**
 * Largest acceptable replacement in decimal GB. A title moving up to a 4K tier from a
 * lower resolution may grow, and Cinematic movies may always grow when that is allowed.
 * Every other replacement must save the required amount.
 */
export function maxReplacementGB(
	sizeGB: number,
	s: Limits,
	tier?: TierKey,
	resolution?: number
): number {
	if (tier === 'movie_cinematic' && s.growCinematic) return Infinity;
	if (is4k(tier) && (resolution ?? 0) < 2160) return Infinity;
	return sizeGB - requiredSaving(sizeGB, s);
}

/** Skips a search that could not save enough even when the tier's target size is found. */
export function worthSearching(
	sizeGB: number,
	hours: number,
	targetGBPerHour: number | undefined,
	s: Limits,
	tier?: TierKey,
	resolution?: number
) {
	if (!targetGBPerHour || !(hours > 0)) return sizeGB > requiredSaving(sizeGB, s);
	return targetGBPerHour * hours <= maxReplacementGB(sizeGB, s, tier, resolution);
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
};
export type Choice = {
	/** Hard limit in GB: the required saving and the movie size limit. */
	limit: number;
	/** The tier's own limit in GB. */
	max: number;
	/** How far above `max` to go when nothing fits, in percent. */
	overMax: number;
	/** Score of the current file. */
	score: number;
	/** Titles on Arr's blocklist. Arr skips that check for releases it rejects earlier. */
	blocked?: Set<string>;
};
/**
 * Arr refuses these because the current file is good enough or the file is over its size
 * limit. A smaller file with the same score is still what a controlled replacement wants.
 */
const soft =
	/larger than maximum allowed|meets cutoff|within Custom Format score increment|equal or higher Custom Format score/i;

const gb = (r: Candidate) => r.size / 1e9;
function sort<T extends Candidate>(releases: T[], c: Choice) {
	const usable = releases.filter((r) => r.size > 0 && !r.temporarilyRejected && gb(r) <= c.limit);
	const approved = usable.filter((r) => r.approved && !r.rejected);
	// Without a required saving the file may grow, so only Arr's own choices count.
	const equal = !Number.isFinite(c.limit)
		? []
		: usable.filter(
				(r) =>
					!r.approved &&
					!!r.rejections?.length &&
					r.rejections.every((x) => soft.test(x)) &&
					(r.customFormatScore ?? -Infinity) >= c.score &&
					!c.blocked?.has(r.title ?? '')
			);
	return { approved, equal };
}

/** Every release that may be used: within the tier's limit, or above it when there is none. */
export function acceptable<T extends Candidate>(releases: T[], c: Choice): T[] {
	const { approved, equal } = sort(releases, c);
	const all = [...approved, ...equal];
	const inside = all.filter((r) => gb(r) <= c.max);
	if (inside.length || !Number.isFinite(c.limit)) return inside;
	return all.filter((r) => gb(r) <= c.max * (1 + c.overMax / 100));
}

/**
 * The best release within the tier's limit by Arr's own ranking. When there is none, a
 * smaller file that Arr only refuses for not being better, and last the smallest file above
 * the tier's limit, so that titles without a perfect match are not left at full size.
 */
export function pickRelease<T extends Candidate>(releases: T[], c: Choice): T | undefined {
	const weight = (a: T, b: T) => (a.releaseWeight ?? 0) - (b.releaseWeight ?? 0);
	const { approved, equal } = sort(releases, c);
	return (
		approved.filter((r) => gb(r) <= c.max).sort(weight)[0] ??
		equal
			.filter((r) => gb(r) <= c.max)
			.sort((a, b) => (b.customFormatScore ?? 0) - (a.customFormatScore ?? 0) || weight(a, b))[0] ??
		acceptable(releases, c).sort((a, b) => a.size - b.size)[0]
	);
}
