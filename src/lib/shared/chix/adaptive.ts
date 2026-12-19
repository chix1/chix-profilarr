// Pure, deterministic classification. No network, persistence or Arr writes.
export type Visual = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export type Audience = 'EXCEPTIONAL' | 'HIGH' | 'NORMAL' | 'LOW' | 'UNKNOWN';
export type Relevance = 'NEW' | 'ACTIVE' | 'ESTABLISHED' | 'UPCOMING' | 'UNKNOWN';
export type Kind = 'movie' | 'tv';
export type GenreClass = 'visual' | 'medium' | 'low' | 'strongLow' | 'neutral';
export type ProfileKey =
	| 'movie_cinematic'
	| 'movie_premium'
	| 'movie_standard'
	| 'movie_compact'
	| 'tv_cinematic'
	| 'tv_standard'
	| 'tv_compact';
export type Rating = { value: number; votes: number; scale: number };
export type Episode = { season: number; number: number; runtime?: number; aired?: string };
export type Metadata = {
	kind: Kind;
	tmdbId?: number;
	imdbId?: string;
	tvdbId?: number;
	genres?: number[];
	keywords?: number[];
	language?: string;
	countries?: string[];
	imdb?: Rating;
	tmdb?: Rating;
	original?: string;
	digital?: string;
	physical?: string;
	first?: string;
	last?: string;
	next?: string;
	status?: string;
	episodes?: Episode[];
	runtime?: number;
	episodeCount?: number;
	seasonCount?: number;
	currentGB?: number;
	error?: string;
	source?: Record<string, string>;
};
export type Keyword = {
	name: string;
	group: string;
	level: 'high' | 'medium' | 'strongLow' | 'weakLow';
	genres: number[];
	id?: number;
	verified?: string;
};
export type Award = {
	tmdbId: number;
	kind: Kind;
	category: string;
	source: string;
	verified: boolean;
};
export type Rule = {
	id: string;
	target: ProfileKey;
	visual?: Visual[];
	audience?: Audience[];
	relevance?: Relevance[];
	award?: boolean;
	hours?: number;
};
export type Threshold = {
	class: Exclude<Audience, 'LOW' | 'UNKNOWN'>;
	rating: number;
	votes: number;
};
export type Config = {
	version: 1;
	name: string;
	enabled: boolean;
	automatic: boolean;
	profiles: Record<
		ProfileKey,
		{ name: string; resolution: number; min: number; target: number; max: number; rank: number }
	>;
	mappings: Partial<Record<ProfileKey, number>>;
	genres: Record<Kind, Record<string, { name: string; class: GenreClass }>>;
	keywords: Keyword[];
	thresholds: Record<Kind, Record<'imdb' | 'tmdb', Threshold[]>>;
	alternatives: Record<Kind, Record<'imdb' | 'tmdb', { rating: number; votes: number }[]>>;
	regions: { languages: string[]; countries: string[]; multiplier: number }[];
	awards: Award[];
	overrides: Record<string, Visual>;
	locks: Record<string, ProfileKey>;
	rules: Record<Kind, Rule[]>;
	newDays: number;
	activeDays: number;
	upcomingDays: number;
	maxTVHours: number;
	maxTVGB: number;
	maxMovieGB: number;
	upgradeDays: number;
	downgradeDays: number;
	ratingHysteresis: number;
	voteHysteresis: number;
	evaluationHours: number;
	cacheDays: {
		genres: number;
		keywords: number;
		newRatings: number;
		establishedRatings: number;
		activeTV: number;
		endedTV: number;
		newRelease: number;
		establishedRelease: number;
	};
};
export const DAY = 86400000;
const audienceRank: Record<Audience, number> = {
	UNKNOWN: -1,
	LOW: 0,
	NORMAL: 1,
	HIGH: 2,
	EXCEPTIONAL: 3
};
export const validRating = (r?: Rating): r is Rating =>
	!!r &&
	r.scale === 10 &&
	Number.isFinite(r.value) &&
	r.value >= 0 &&
	r.value <= 10 &&
	Number.isSafeInteger(r.votes) &&
	r.votes > 0;
const date = (s?: string) => (s && Number.isFinite(Date.parse(s)) ? Date.parse(s) : undefined);
const median = (ns: number[]) => {
	const s = ns.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
	return s.length
		? (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2
		: undefined;
};
export function runtime(m: Metadata) {
	if (m.kind === 'movie') return m.runtime && m.runtime > 0 ? m.runtime / 60 : undefined;
	const eps = [
		...new Map(
			(m.episodes ?? []).filter((e) => e.season > 0).map((e) => [`${e.season}:${e.number}`, e])
		).values()
	];
	if (!eps.length || (m.episodeCount != null && eps.length < m.episodeCount)) return undefined;
	const seasons = new Map<number, number[]>();
	for (const e of eps)
		if (e.runtime && e.runtime > 0)
			seasons.set(e.season, [...(seasons.get(e.season) ?? []), e.runtime]);
	const whole = median(eps.map((e) => e.runtime ?? 0));
	let minutes = 0;
	for (const e of eps) {
		const n =
			e.runtime && e.runtime > 0
				? e.runtime
				: (median(seasons.get(e.season) ?? []) ?? whole ?? m.runtime);
		if (!n || !Number.isFinite(n) || n <= 0) return undefined;
		minutes += n;
	}
	return minutes / 60;
}
const visualAward = (a: Award) =>
	(a.kind === 'tv'
		? ['Emmy – Cinematography', 'Emmy – Special Visual Effects']
		: [
				'Academy Award – Cinematography',
				'Academy Award – Visual Effects',
				'BAFTA – Cinematography',
				'BAFTA – Special Visual Effects'
			]
	).includes(a.category);
const audienceAward = (a: Award) =>
	[
		'Academy Award – Best Picture',
		'Emmy – Outstanding Drama Series',
		'Emmy – Outstanding Comedy Series'
	].includes(a.category);
export function visual(m: Metadata, c: Config, override?: Visual) {
	const reasons: string[] = [];
	const awards = c.awards.filter(
		(a) => a.verified && !!a.source && a.tmdbId === m.tmdbId && a.kind === m.kind
	);
	const award = awards.some(visualAward);
	if (override) return { value: override, reasons: ['Manual Visual Class override'], award };
	const ids = [...new Set(m.genres ?? [])];
	const gs = ids.map((id) => c.genres[m.kind][id]);
	const unknown = gs.some((g) => !g);
	const ks = c.keywords.filter((k) => k.id && k.verified && m.keywords?.includes(k.id));
	const has = (cl: GenreClass) => gs.some((g) => g?.class === cl);
	const count = gs.filter((g) => g?.class === 'visual').length;
	let value: Visual;
	if (m.kind === 'movie' && award) {
		value = 'HIGH';
		reasons.push('Verified visual award');
	} else if (ks.some((k) => k.level === 'high' && k.genres.some((g) => ids.includes(g)))) {
		value = 'HIGH';
		reasons.push('Verified High keyword with a relevant genre');
	} else if (count >= 2) {
		value = 'HIGH';
		reasons.push('Two distinct visual candidate genres');
	} else if (count) {
		value = 'MEDIUM';
		reasons.push('One visual candidate genre');
	} else if (ks.some((k) => k.level === 'medium')) {
		value = 'MEDIUM';
		reasons.push('Visually sensitive keyword');
	} else if (unknown) {
		value = gs.some(Boolean) ? 'MEDIUM' : 'UNKNOWN';
		reasons.push('Unknown genre requires review');
	} else if (ks.some((k) => k.level === 'strongLow')) {
		value = 'LOW';
		reasons.push('Specific studio or dialogue format');
	} else if (has('strongLow')) {
		value = 'LOW';
		reasons.push('Strong Low genre');
	} else if (has('medium')) {
		value = 'MEDIUM';
		reasons.push('Medium genre');
	} else if (has('low')) {
		value = 'LOW';
		reasons.push('Low candidate without stronger visual signals');
	} else if (ids.length && gs.every((g) => g?.class === 'neutral')) {
		value = 'MEDIUM';
		reasons.push('Only neutral genres');
	} else {
		value = 'UNKNOWN';
		reasons.push('Insufficient genre information');
	}
	if (m.kind === 'tv' && award && value !== 'UNKNOWN') {
		value = value === 'LOW' ? 'MEDIUM' : 'HIGH';
		reasons.push('Verified TV visual award raises at most one step');
	}
	reasons.push(
		...gs.filter(Boolean).map((g) => `${g.name}: ${g.class}`),
		...ks.map((k) => `Keyword: ${k.name} (${k.id})`)
	);
	return { value, reasons, award };
}
export type AudienceState = { value: Audience; source?: 'imdb' | 'tmdb'; qualified?: string[] };
export function audience(
	m: Metadata,
	c: Config,
	previous?: AudienceState
): AudienceState & { reasons: string[] } {
	const source = validRating(m.imdb) ? 'imdb' : validRating(m.tmdb) ? 'tmdb' : undefined;
	const awards = c.awards.some(
		(a) =>
			a.verified && !!a.source && a.tmdbId === m.tmdbId && a.kind === m.kind && audienceAward(a)
	);
	if (!source)
		return {
			value: awards ? ('HIGH' as const) : ('UNKNOWN' as const),
			source,
			qualified: [] as string[],
			reasons: [awards ? 'Verified audience award' : 'No valid rating and vote pair']
		};
	const r = m[source]!;
	const factors = c.regions
		.filter(
			(x) =>
				x.languages.includes(m.language ?? '') || x.countries.some((v) => m.countries?.includes(v))
		)
		.map((x) => x.multiplier);
	const factor = factors.length ? Math.min(...factors) : 1;
	let value: Audience = 'LOW';
	const qualified: string[] = [];
	const tests = [
		...c.thresholds[m.kind][source],
		...c.alternatives[m.kind][source].map((t) => ({ ...t, class: 'HIGH' as const }))
	];
	tests.forEach((t) => {
		const key = JSON.stringify([source, t.class, t.rating, t.votes, factor]);
		const retained = previous?.source === source && previous.qualified?.includes(key);
		if (
			r.value >= t.rating - (retained ? c.ratingHysteresis : 0) &&
			r.votes >= t.votes * factor * (retained ? 1 - c.voteHysteresis : 1)
		) {
			qualified.push(key);
			if (audienceRank[t.class] > audienceRank[value]) value = t.class;
		}
	});
	if (awards && audienceRank[value] < 2) value = 'HIGH';
	return {
		value,
		source,
		qualified,
		reasons: [
			`${source.toUpperCase()} ${r.value}/10, ${r.votes} votes`,
			`Regional vote multiplier: ${factor}`,
			awards ? 'Verified audience award' : 'No audience award'
		]
	};
}
export function relevance(m: Metadata, c: Config, now: number): Relevance {
	if (m.kind === 'movie') {
		const original = date(m.original);
		let release = date(m.digital) ?? date(m.physical) ?? original;
		if (original != null && release != null && release - original > c.newDays * DAY)
			release = original;
		if (release == null) return 'UNKNOWN';
		const age = (now - release) / DAY;
		return age < 0 ? 'UPCOMING' : age < c.newDays ? 'NEW' : 'ESTABLISHED';
	}
	const eps = (m.episodes ?? [])
		.filter((e) => e.season > 0)
		.map((e) => date(e.aired))
		.filter((x): x is number => x != null)
		.sort((a, b) => a - b);
	const first = [eps[0], date(m.first)]
		.filter((n): n is number => n != null)
		.sort((a, b) => a - b)[0];
	if (first == null) return 'UNKNOWN';
	if (first > now) return 'UPCOMING';
	if (now - first < c.newDays * DAY) return 'NEW';
	const ended = ['ended', 'canceled', 'cancelled', 'deleted'].includes(
		m.status?.toLowerCase() ?? ''
	);
	const continuing = ['continuing', 'returning series', 'in production', 'planned'].includes(
		m.status?.toLowerCase() ?? ''
	);
	const last = eps.filter((n) => n <= now).at(-1);
	const next = eps.find((n) => n > now);
	if (
		!ended &&
		((continuing && last != null && now - last <= c.activeDays * DAY) ||
			(next != null && next - now <= c.upcomingDays * DAY))
	)
		return 'ACTIVE';
	return ended || (m.episodes?.length && m.status) ? 'ESTABLISHED' : 'UNKNOWN';
}
export function evaluate(
	m: Metadata,
	c: Config,
	identity: string,
	now: number,
	previous?: AudienceState
) {
	const v = visual(m, c, c.overrides[identity]);
	const a = audience(m, c, previous);
	const rel = relevance(m, c, now);
	const hours = runtime(m);
	const storage =
		hours == null
			? 'UNKNOWN'
			: hours <= 15
				? 'SHORT'
				: hours <= 40
					? 'MEDIUM'
					: hours <= 60
						? 'LONG'
						: 'EXTENDED';
	const trace = c.rules[m.kind].map((r) => {
		const conditions = {
			visual: !r.visual || r.visual.includes(v.value),
			audience: !r.audience || r.audience.includes(a.value),
			relevance: !r.relevance || r.relevance.includes(rel),
			award: !r.award || v.award,
			runtime: r.hours == null || (hours != null && hours <= r.hours),
			budget:
				r.target !== 'tv_cinematic' ||
				(hours != null &&
					hours <= c.maxTVHours &&
					hours * c.profiles.tv_cinematic.target <= c.maxTVGB)
		};
		return {
			rule: r.id,
			target: r.target,
			conditions,
			matched: Object.values(conditions).every(Boolean)
		};
	});
	const chosen = trace.find((t) => t.matched);
	const lock = c.locks[identity];
	const target = lock ?? chosen?.target ?? (m.kind === 'movie' ? 'movie_standard' : 'tv_standard');
	const estimatedGB =
		hours == null
			? undefined
			: Math.min(hours * c.profiles[target].target, m.kind === 'movie' ? c.maxMovieGB : Infinity);
	return {
		visual: v.value,
		audience: a.value,
		relevance: rel,
		hours,
		storage,
		target,
		rule: lock ? 'Manual lock' : (chosen?.rule ?? 'Fallback'),
		mapped: c.mappings[target],
		estimatedGB,
		currentGB: m.currentGB,
		differenceGB:
			m.currentGB != null && estimatedGB != null ? m.currentGB - estimatedGB : undefined,
		locked: !!lock,
		reasons: [...v.reasons, ...a.reasons],
		trace,
		audienceState: a,
		metadata: m
	};
}
export type Decision = ReturnType<typeof evaluate>;
export type Confirmation = {
	initial?: boolean;
	target: ProfileKey;
	elapsed: number;
	checked: number;
	paused: boolean;
	applied?: ProfileKey;
	current?: number;
	audience?: AudienceState;
	revision?: number;
};
export function stabilize(
	d: Decision,
	c: Config,
	old: Confirmation | undefined,
	now: number,
	current: number,
	existing: boolean,
	revision: number
) {
	const incomplete =
		!!d.metadata.error ||
		d.visual === 'UNKNOWN' ||
		d.relevance === 'UNKNOWN' ||
		(d.audience === 'UNKNOWN' && old?.audience != null && old.audience.value !== 'UNKNOWN');
	const external = old?.current != null && old.current !== current;
	const same = old?.target === d.target && old.revision === revision;
	const elapsed =
		incomplete && old
			? old.elapsed
			: same
				? old.elapsed + (!old.paused && !incomplete ? Math.max(0, now - old.checked) : 0)
				: 0;
	const currentKey = (Object.keys(c.mappings) as ProfileKey[]).find(
		(k) => c.mappings[k] === current
	);
	const rank = currentKey ? c.profiles[currentKey].rank : undefined;
	const days = rank != null && c.profiles[d.target].rank > rank ? c.upgradeDays : c.downgradeDays;
	const initial = old?.initial ?? (!old && !existing);
	const required = initial ? 0 : days * DAY;
	const state: Confirmation = {
		initial,
		target: incomplete && old ? old.target : d.target,
		elapsed,
		checked: now,
		paused: incomplete,
		applied: old?.applied,
		current: old?.current ?? current,
		audience: incomplete ? old?.audience : d.audienceState,
		revision: incomplete && old ? old.revision : revision
	};
	const blocked = d.locked
		? 'Manual profile lock'
		: external
			? 'External profile change requires review'
			: incomplete
				? 'Insufficient metadata; confirmation paused'
				: !d.mapped
					? 'Unmapped profile'
					: d.mapped === current
						? 'Already assigned'
						: elapsed < required
							? 'Pending confirmation'
							: '';
	return { state, blocked, remainingDays: Math.max(0, (required - elapsed) / DAY) };
}
