import seed from './adaptive-default.json' with { type: 'json' };
import type { Config, ProfileKey } from './adaptive.ts';
export const baseline = () => structuredClone(seed) as Config;
export function validateAdaptive(value: unknown): value is Config {
	try {
		const c = value as Config;
		const base = baseline();
		if (
			c.version !== 1 ||
			typeof c.name !== 'string' ||
			!c.name.trim() ||
			c.name.length > 200 ||
			typeof c.enabled !== 'boolean' ||
			typeof c.automatic !== 'boolean'
		)
			return false;
		const keys = Object.keys(base.profiles) as ProfileKey[];
		for (const key of keys) {
			const p = c.profiles[key];
			if (
				!p ||
				typeof p.name !== 'string' ||
				![1080, 2160].includes(p.resolution) ||
				![p.min, p.target, p.max, p.rank].every((n) => Number.isFinite(n) && n > 0) ||
				p.min > p.target ||
				p.target > p.max
			)
				return false;
		}
		if (Object.keys(c.profiles).length !== 7) return false;
		for (const [k, v] of Object.entries(c.mappings))
			if (!keys.includes(k as ProfileKey) || !Number.isSafeInteger(v) || v! <= 0) return false;
		for (const kind of ['movie', 'tv'] as const) {
			if (!c.rules[kind].length || c.rules[kind].length > 200) return false;
			const ids = new Set<string>();
			for (const r of c.rules[kind]) {
				if (
					typeof r.id !== 'string' ||
					ids.has(r.id) ||
					!keys.includes(r.target) ||
					!r.target.startsWith(kind + '_')
				)
					return false;
				ids.add(r.id);
				if (
					r.visual?.some((v) => !['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'].includes(v)) ||
					r.audience?.some(
						(v) => !['EXCEPTIONAL', 'HIGH', 'NORMAL', 'LOW', 'UNKNOWN'].includes(v)
					) ||
					r.relevance?.some(
						(v) => !['NEW', 'ACTIVE', 'ESTABLISHED', 'UPCOMING', 'UNKNOWN'].includes(v)
					) ||
					(r.hours != null && (!Number.isFinite(r.hours) || r.hours <= 0))
				)
					return false;
			}
			for (const [id, g] of Object.entries(c.genres[kind]))
				if (
					!/^[1-9]\d*$/.test(id) ||
					typeof g.name !== 'string' ||
					!['visual', 'medium', 'low', 'strongLow', 'neutral'].includes(g.class)
				)
					return false;
			for (const source of ['imdb', 'tmdb'] as const) {
				for (const t of [...c.thresholds[kind][source], ...c.alternatives[kind][source]])
					if (
						!Number.isFinite(t.rating) ||
						t.rating < 0 ||
						t.rating > 10 ||
						!Number.isFinite(t.votes) ||
						t.votes <= 0
					)
						return false;
				if (
					c.thresholds[kind][source].some(
						(t) => !['EXCEPTIONAL', 'HIGH', 'NORMAL'].includes(t.class)
					)
				)
					return false;
			}
		}
		if (c.keywords.length > 1000) return false;
		for (const k of c.keywords)
			if (
				typeof k.name !== 'string' ||
				!k.name.trim() ||
				typeof k.group !== 'string' ||
				!['high', 'medium', 'strongLow', 'weakLow'].includes(k.level) ||
				!Array.isArray(k.genres) ||
				k.genres.some((g) => !Number.isSafeInteger(g) || g <= 0) ||
				(k.id != null && (!Number.isSafeInteger(k.id) || k.id <= 0)) ||
				(k.verified != null && typeof k.verified !== 'string')
			)
				return false;
		for (const r of c.regions)
			if (
				!Array.isArray(r.languages) ||
				!Array.isArray(r.countries) ||
				[...r.languages, ...r.countries].some((x) => typeof x !== 'string') ||
				!Number.isFinite(r.multiplier) ||
				r.multiplier <= 0 ||
				r.multiplier > 1
			)
				return false;
		for (const a of c.awards)
			if (
				!Number.isSafeInteger(a.tmdbId) ||
				a.tmdbId <= 0 ||
				!['movie', 'tv'].includes(a.kind) ||
				typeof a.category !== 'string' ||
				typeof a.source !== 'string' ||
				typeof a.verified !== 'boolean'
			)
				return false;
		if (
			Object.values(c.overrides).some((v) => !['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'].includes(v)) ||
			Object.values(c.locks).some((v) => !keys.includes(v))
		)
			return false;
		for (const k of [
			'newDays',
			'activeDays',
			'upcomingDays',
			'maxTVHours',
			'maxTVGB',
			'maxMovieGB',
			'upgradeDays',
			'downgradeDays',
			'ratingHysteresis',
			'voteHysteresis',
			'evaluationHours'
		] as const)
			if (!Number.isFinite(c[k]) || c[k] < 0 || c[k] > 100000) return false;
		if (c.evaluationHours < 1 || c.newDays < 1 || c.voteHysteresis >= 1 || c.ratingHysteresis > 2)
			return false;
		if (
			Object.keys(base.cacheDays).some(
				(k) =>
					!Number.isFinite(c.cacheDays[k as keyof Config['cacheDays']]) ||
					c.cacheDays[k as keyof Config['cacheDays']] <= 0
			)
		)
			return false;
		return true;
	} catch {
		return false;
	}
}
