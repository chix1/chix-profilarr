import { type Rule, validGroup } from './rules.ts';
import {
	classificationDefaults,
	validateClassification,
	tierKeys,
	type Classification
} from './classification.ts';
export const defaults = {
	enabled: false,
	scheduled: false,
	protect: false,
	autoRestore: false,
	watch: false,
	replace: false,
	autoReplace: false,
	interval: 60,
	refresh: 60,
	perRun: 5,
	perDay: 20,
	cooldownHours: 168,
	fallback: 0,
	rules: [] as Rule[],
	excludedTags: '',
	excludedRoots: '',
	locked: [] as number[],
	arrRoot: '/data/media',
	settleSeconds: 120,
	keep: 0,
	languages: 'sv,en',
	english: 'missing',
	conflict: 'skip',
	bazarrUrl: '',
	bazarrRoot: '/data/media',
	sync: true,
	audio: false,
	searchMissing: false,
	tmdb: false,
	tautulliUrl: '',
	tautulliSection: 0,
	minGB: 1,
	minPercent: 20,
	minScore: 0,
	improvement: 1,
	maxGB: 0,
	rangeMin: 0,
	rangeMax: 0,
	perMinutes: 0,
	resolutions: '',
	codecs: '',
	hdr: '',
	daily: 2,
	replaceHours: 168,
	concurrent: 1,
	searches: 10,
	classification: classificationDefaults() as Classification
};
export type Settings = typeof defaults;
export type Secrets = { bazarr: string; tmdb: string; tautulli: string };
export function validate(s: Settings) {
	if (!s || Object.keys(s).some((k) => !Object.hasOwn(defaults, k))) return false;
	for (const [key, v] of Object.entries(defaults)) {
		const x = s[key as keyof Settings];
		if (typeof x !== typeof v || (typeof x === 'string' && x.length > 4096)) return false;
		if (
			typeof x === 'number' &&
			(!Number.isFinite(x) || x > 1e8 || (key === 'minScore' ? x < -1e8 : x < 0))
		)
			return false;
	}
	for (const i of [
		s.interval,
		s.refresh,
		s.perRun,
		s.perDay,
		s.cooldownHours,
		s.daily,
		s.concurrent,
		s.replaceHours,
		s.searches,
		s.settleSeconds
	]) {
		if (!Number.isSafeInteger(i) || i < 1) return false;
	}
	if (
		s.perRun > 500 ||
		s.interval > 10080 ||
		s.concurrent > 100 ||
		s.searches > 200 ||
		s.settleSeconds < 30 ||
		s.minPercent > 100 ||
		!Number.isSafeInteger(s.keep)
	)
		return false;
	if (
		!Number.isSafeInteger(s.fallback) ||
		!Array.isArray(s.locked) ||
		!s.locked.every((x) => Number.isSafeInteger(x) && x > 0)
	)
		return false;
	if (
		!['missing', 'external', 'manual', 'bazarr'].includes(s.english) ||
		!['skip', 'review'].includes(s.conflict)
	)
		return false;
	if (
		!s.arrRoot.startsWith('/') ||
		!s.bazarrRoot.startsWith('/') ||
		[s.arrRoot, s.bazarrRoot].some((p) => p.split('/').includes('..') || /[\\\0]/.test(p))
	)
		return false;
	for (const base of [s.bazarrUrl, s.tautulliUrl]) {
		if (!base) continue;
		const u = new URL(base);
		if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
			return false;
	}
	if ((s.autoRestore && !s.protect) || (s.autoReplace && !s.replace)) return false;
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
