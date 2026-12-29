import { type Rule, validGroup } from './rules.ts';
import { requirable } from './language.ts';
import {
	classificationDefaults,
	validateClassification,
	tierKeys,
	type Classification
} from './classification.ts';
export const defaults = {
	enabled: false,
	scheduled: false,
	interval: 60,
	refresh: 60,
	perRun: 5,
	perDay: 20,
	cooldownHours: 168,
	fallback: 0,
	/** Only Upgrades may replace files that already exist. */
	guardFiles: false,
	savePercent: 25,
	saveGB: 2,
	maxReplace: 2,
	/** Cinematic movies may be replaced with a larger file, up to the tier and movie limits. */
	growCinematic: true,
	/** Fewest seeders a replacement may have. */
	minSeeders: 10,
	/** Movies tried per replacement before a run gives up. */
	maxTries: 3,
	/** A movie without a match is searched for again after this many days. */
	retryDays: 7,
	/** Upgrades picks season packs so that a series has as few release groups as possible. */
	sameGroup: true,
	/** How much lower a pack may score than the best one for its season to match the group. */
	groupScorePercent: 5,
	/** The only language this instance may download. Empty follows the quality profiles. */
	language: '',
	/** Titles in that language that the metadata calls something else, one per line. */
	nativeTitles: '',
	/** Replace dubbed movies whose file turns out to lack the language. */
	checkAudio: false,
	/** Accept releases from groups the quality profiles do not know. */
	unknownGroups: false,
	/** Set the profile of newly added titles within minutes, outside the daily limit. */
	newTitles: false,
	newMinutes: 10,
	/** Searches for newly added titles per 24 hours. 0 leaves searching to Arr. */
	newPerDay: 10,
	/** Searches per 24 hours for monitored titles without a file, spread over the day. 0 is off. */
	missingPerDay: 0,
	/** A missing title is searched for again after this many days. */
	missingDays: 30,
	/** Decide when a title is added and once more a year after its premiere. */
	lockDecisions: false,
	rules: [] as Rule[],
	excludedTags: '',
	excludedRoots: '',
	locked: [] as number[],
	tmdb: false,
	tautulliUrl: '',
	tautulliSection: 0,
	classification: classificationDefaults() as Classification
};
export type Settings = typeof defaults;
export type Secrets = { tmdb: string; tautulli: string };
export function validate(s: Settings) {
	if (!s || Object.keys(s).some((k) => !Object.hasOwn(defaults, k))) return false;
	for (const [key, v] of Object.entries(defaults)) {
		const x = s[key as keyof Settings];
		if (typeof x !== typeof v || (typeof x === 'string' && x.length > 4096)) return false;
		if (typeof x === 'number' && (!Number.isFinite(x) || x > 1e8 || x < 0)) return false;
	}
	for (const i of [s.interval, s.refresh, s.perRun, s.perDay, s.cooldownHours]) {
		if (!Number.isSafeInteger(i) || i < 1) return false;
	}
	for (const i of [
		s.newMinutes,
		s.newPerDay,
		s.maxReplace,
		s.maxTries,
		s.retryDays,
		s.minSeeders,
		s.missingPerDay,
		s.missingDays
	])
		if (!Number.isSafeInteger(i)) return false;
	if (s.missingPerDay > 500 || s.missingDays < 1) return false;
	if (s.newMinutes < 1 || s.newMinutes > 1440 || s.savePercent >= 100) return false;
	if (s.maxTries < 1 || s.maxTries > 5 || s.retryDays < 1) return false;
	if (s.groupScorePercent > 100) return false;
	if (s.language && !requirable.includes(s.language)) return false;
	if (s.perRun > 500 || s.interval > 10080) return false;
	if (
		!Number.isSafeInteger(s.fallback) ||
		!Array.isArray(s.locked) ||
		!s.locked.every((x) => Number.isSafeInteger(x) && x > 0)
	)
		return false;
	if (s.tautulliUrl) {
		const u = new URL(s.tautulliUrl);
		if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
			return false;
	}
	if (!validateClassification(s.classification)) return false;
	return (
		Array.isArray(s.rules) &&
		s.rules.length <= 100 &&
		s.rules.every(
			(r) =>
				typeof r.name === 'string' &&
				r.name.trim() &&
				r.name.length < 100 &&
				Number.isSafeInteger(r.priority) &&
				typeof r.enabled === 'boolean' &&
				Number.isSafeInteger(r.target) &&
				(r.tier == null ? r.target > 0 : tierKeys.includes(r.tier) && r.target >= 0) &&
				(r.baseline == null || (typeof r.baseline === 'string' && r.baseline.length < 20)) &&
				validGroup(r.when) &&
				(!r.leave || validGroup(r.leave))
		)
	);
}
