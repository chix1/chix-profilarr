import type { TierKey } from './classification.ts';

export const year = 365 * 86400000;
/** A profile decision. It is reviewed once when `due` passes; 0 means it is final. */
export type Decision = { target: number; time: number; due: number };
export type Limits = { savePercent: number; saveGB: number };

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
 * lower resolution may grow; every other replacement must save the required amount.
 */
export function maxReplacementGB(
	sizeGB: number,
	s: Limits,
	tier?: TierKey,
	resolution?: number
): number {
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
type Candidate = {
	size: number;
	approved: boolean;
	rejected: boolean;
	temporarilyRejected?: boolean;
	releaseWeight?: number;
};
/** The best release by Arr's own ranking among those Arr accepts and the size rule allows. */
export function pickRelease<T extends Candidate>(releases: T[], maxGB: number) {
	return releases
		.filter(
			(r) =>
				r.approved && !r.rejected && !r.temporarilyRejected && r.size > 0 && r.size / 1e9 <= maxGB
		)
		.sort((a, b) => (a.releaseWeight ?? 0) - (b.releaseWeight ?? 0))[0];
}
