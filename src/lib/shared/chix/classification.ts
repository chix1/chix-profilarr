// Pure, deterministic classification used by Dynamic Profiles rules.
// No network, persistence or Arr writes. Profile selection lives in the rules.
import seed from './classification-default.json' with { type: 'json' };

export type Visual = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export type Audience = 'EXCEPTIONAL' | 'HIGH' | 'NORMAL' | 'LOW' | 'UNKNOWN';
export type Relevance = 'NEW' | 'ACTIVE' | 'ESTABLISHED' | 'UPCOMING' | 'UNKNOWN';
export type Storage = 'SHORT' | 'MEDIUM' | 'LONG' | 'EXTENDED' | 'UNKNOWN';
export type Kind = 'movie' | 'tv';
export type GenreClass = 'visual' | 'medium' | 'low' | 'strongLow' | 'neutral';
export type KeywordLevel = 'high' | 'medium' | 'strongLow' | 'weakLow';
export const tierKeys = [
	'movie_cinematic',
	'movie_premium',
	'movie_standard',
	'movie_compact',
	'tv_cinematic',
	'tv_standard',
	'tv_compact'
] as const;
export type TierKey = (typeof tierKeys)[number];
export const visuals: Visual[] = ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
export const audiences: Audience[] = ['EXCEPTIONAL', 'HIGH', 'NORMAL', 'LOW', 'UNKNOWN'];
export const relevances: Relevance[] = ['NEW', 'ACTIVE', 'ESTABLISHED', 'UPCOMING', 'UNKNOWN'];
export const storages: Storage[] = ['SHORT', 'MEDIUM', 'LONG', 'EXTENDED', 'UNKNOWN'];
export const genreClasses: GenreClass[] = ['visual', 'medium', 'low', 'strongLow', 'neutral'];
export const keywordLevels: KeywordLevel[] = ['high', 'medium', 'strongLow', 'weakLow'];
export const awardCategories = [
	'Academy Award – Cinematography',
	'Academy Award – Visual Effects',
	'BAFTA – Cinematography',
	'BAFTA – Special Visual Effects',
	'Emmy – Cinematography',
	'Emmy – Special Visual Effects',
	'Academy Award – Best Picture',
	'Emmy – Outstanding Drama Series',
	'Emmy – Outstanding Comedy Series'
] as const;

export type Rating = { value: number; votes: number; scale: number };
export type Episode = { season: number; number: number; runtime?: number; aired?: string };
export type Metadata = {
	kind: Kind;
	tmdbId?: number;
	imdbId?: string;
	tvdbId?: number;
	genres?: number[];
	unmapped?: string[];
	keywords?: number[];
	language?: string;
	countries?: string[];
	imdb?: Rating;
	tmdb?: Rating;
	original?: string;
	digital?: string;
	physical?: string;
	first?: string;
	status?: string;
	episodes?: Episode[];
	runtime?: number;
	episodeCount?: number;
	error?: string;
};
export type Keyword = {
	name: string;
	group: string;
	level: KeywordLevel;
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
export type Threshold = { class: 'EXCEPTIONAL' | 'HIGH' | 'NORMAL'; rating: number; votes: number };
export type Tier = {
	name: string;
	resolution: number;
	min: number;
	target: number;
	max: number;
	rank: number;
	/** Quality Profile ID in this Arr instance. 0 means unmapped. */
	profile: number;
	/**
	 * Default Quality Profile, identified by linked database and exact profile name.
	 * Resolved to a stable profile ID once found. Null means no default.
	 */
	source?: { database: DatabaseKey; profile: string } | null;
};
/** Community databases, identified by repository rather than display name. */
export const databases = {
	dictionarry: {
		name: 'Dictionarry',
		repositories: ['dictionarry-hub/database', 'dictionarry-hub/db']
	},
	dumpstarr: { name: 'Dumpstarr', repositories: ['dumpstarr/database'] }
} as const;
export type DatabaseKey = keyof typeof databases;
/** owner/repo of a GitHub URL, lowercase, or '' when it is not one. */
export function repositoryOf(url: string) {
	const m = /github\.com[/:]([^/]+)\/([^/#?]+)/i.exec(url.trim());
	return m ? `${m[1]}/${m[2].replace(/\.git$/i, '')}`.toLowerCase() : '';
}
export type Classification = {
	version: 2;
	baseline: number;
	name: string;
	tiers: Record<TierKey, Tier>;
	genres: Record<Kind, Record<string, { name: string; class: GenreClass }>>;
	keywords: Keyword[];
	thresholds: Record<Kind, Record<'imdb' | 'tmdb', Threshold[]>>;
	alternatives: Record<Kind, Record<'imdb' | 'tmdb', { rating: number; votes: number }[]>>;
	regions: { languages: string[]; countries: string[]; multiplier: number }[];
	awards: Award[];
	/** Visual Class overrides keyed by external identity (tmdb:1, tvdb:2). */
	overrides: Record<string, Visual>;
	/** Quality Profile locks keyed by external identity. */
	locks: Record<string, number>;
	newDays: number;
	activeDays: number;
	upcomingDays: number;
	maxTVHours: number;
	maxTVGB: number;
	maxMovieGB: number;
	confirm: boolean;
	upgradeDays: number;
	downgradeDays: number;
	initialDays: number;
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
export const BASELINE_VERSION = 2;
/**
 * Keywords shipped in baseline 1 that never resolved to a TMDb keyword. Removed from
 * existing installations only while they still match the shipped entry exactly.
 */
const retired: Record<string, Pick<Keyword, 'group' | 'level' | 'genres'>> = {
	'interstellar travel': { group: 'Space', level: 'high', genres: [878, 10765, 28, 12, 10759] },
	'interplanetary travel': { group: 'Space', level: 'high', genres: [878, 10765, 28, 12, 10759] },
	'galactic war': { group: 'Space', level: 'high', genres: [878, 10765, 28, 12, 10759] },
	'magical world': { group: 'Fantasy', level: 'high', genres: [14, 10765, 12, 10759, 16] },
	'mythological creature': { group: 'Fantasy', level: 'high', genres: [14, 10765, 12, 10759, 16] },
	superpowers: { group: 'Superheroes', level: 'high', genres: [28, 12, 14, 878, 16, 10759, 10765] },
	'superhero universe': {
		group: 'Superheroes',
		level: 'high',
		genres: [28, 12, 14, 878, 16, 10759, 10765]
	},
	'powered armor': {
		group: 'Superheroes',
		level: 'high',
		genres: [28, 12, 14, 878, 16, 10759, 10765]
	},
	'large scale battle': {
		group: 'Action',
		level: 'high',
		genres: [28, 12, 10752, 878, 53, 27, 10759, 10765, 10768]
	},
	'deep sea exploration': { group: 'Nature', level: 'high', genres: [99, 12, 10759] },
	'ocean life': { group: 'Nature', level: 'high', genres: [99, 12, 10759] },
	'situation comedy': { group: 'Strong Low', level: 'strongLow', genres: [] }
};
const sameGenres = (a: number[], b: number[]) =>
	a.length === b.length && [...a].sort().join() === [...b].sort().join();
/** Brings a stored classification up to the current baseline. Idempotent; user edits are kept. */
export function upgradeClassification(input: Classification): Classification {
	if (input.baseline >= BASELINE_VERSION) return input;
	const c = structuredClone(input);
	const seed = classificationDefaults();
	if (c.baseline < 2) {
		c.keywords = c.keywords.filter((k) => {
			const old = retired[k.name];
			const unchanged =
				old &&
				!k.id &&
				k.group === old.group &&
				k.level === old.level &&
				sameGenres(k.genres, old.genres);
			return !unchanged;
		});
		for (const key of tierKeys)
			if (c.tiers[key] && c.tiers[key].source === undefined)
				c.tiers[key].source = seed.tiers[key].source;
	}
	c.baseline = BASELINE_VERSION;
	return c;
}
export const classificationDefaults = () => structuredClone(seed) as Classification;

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
/** Total ordinary runtime in hours. Season 0 is excluded; known future episodes are included. */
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
const awardsFor = (m: Metadata, c: Classification) =>
	c.awards.filter((a) => a.verified && !!a.source && a.tmdbId === m.tmdbId && a.kind === m.kind);

/** Visual Class. First matching step wins; genre order and duplicates never matter. */
export function visual(m: Metadata, c: Classification, override?: Visual) {
	const reasons: string[] = [];
	const award = awardsFor(m, c).some(visualAward);
	if (override) return { value: override, reasons: ['Manual Visual Class override'], award };
	const ids = [...new Set(m.genres ?? [])];
	const gs = ids.map((id) => c.genres[m.kind][id]);
	const unknown = gs.some((g) => !g) || !!m.unmapped?.length;
	const ks = c.keywords.filter((k) => k.id && k.verified && m.keywords?.includes(k.id));
	const has = (cl: GenreClass) => gs.some((g) => g?.class === cl);
	const count = gs.filter((g) => g?.class === 'visual').length;
	let value: Visual;
	if (m.kind === 'movie' && award) {
		value = 'HIGH';
		reasons.push('Verified visual award');
	} else if (ks.some((k) => k.level === 'high' && k.genres.some((g) => ids.includes(g)))) {
		value = 'HIGH';
		reasons.push('High keyword with a relevant genre');
	} else if (count >= 2) {
		value = 'HIGH';
		reasons.push('Two distinct visual candidate genres');
	} else if (count) {
		value = 'MEDIUM';
		reasons.push('One visual candidate genre');
	} else if (ks.some((k) => k.level === 'medium')) {
		value = 'MEDIUM';
		reasons.push('Medium keyword');
	} else if (unknown && !has('medium')) {
		// Unknown future genres are never treated as Low.
		value = gs.some(Boolean) ? 'MEDIUM' : 'UNKNOWN';
		reasons.push('Unknown genre · review');
	} else if (ks.some((k) => k.level === 'strongLow')) {
		value = 'LOW';
		reasons.push('Strong Low keyword');
	} else if (has('strongLow')) {
		value = 'LOW';
		reasons.push('Strong Low genre');
	} else if (has('medium')) {
		value = 'MEDIUM';
		reasons.push('Medium genre');
	} else if (has('low')) {
		value = 'LOW';
		reasons.push(
			ks.some((k) => k.level === 'weakLow')
				? 'Low candidate genre and Weak Low keyword'
				: 'Low candidate genre without stronger signals'
		);
	} else if (ids.length && gs.every((g) => g?.class === 'neutral')) {
		value = 'MEDIUM';
		reasons.push('Only neutral genres');
	} else {
		value = 'UNKNOWN';
		reasons.push('Insufficient genre information');
	}
	if (m.kind === 'tv' && award && value !== 'UNKNOWN') {
		// Several Emmy wins together raise at most one step.
		value = value === 'LOW' ? 'MEDIUM' : 'HIGH';
		reasons.push('Verified TV visual award · one step');
	}
	reasons.push(
		...gs.filter(Boolean).map((g) => `${g.name}: ${g.class}`),
		...(m.unmapped ?? []).map((g) => `${g}: unknown`),
		...ks.map((k) => `Keyword ${k.name}: ${k.level}`)
	);
	return { value, reasons, award };
}

export type AudienceState = { value: Audience; source?: 'imdb' | 'tmdb'; qualified?: string[] };
/** Regional vote multiplier, applied once even when several regions match. */
export function regionFactor(m: Metadata, c: Classification) {
	const factors = c.regions
		.filter(
			(x) =>
				x.languages.includes(m.language ?? '') || x.countries.some((v) => m.countries?.includes(v))
		)
		.map((x) => x.multiplier);
	return factors.length ? Math.min(...factors) : 1;
}
export function audience(
	m: Metadata,
	c: Classification,
	previous?: AudienceState
): AudienceState & { reasons: string[] } {
	// Never mix one source's rating with another source's votes.
	const source = validRating(m.imdb) ? 'imdb' : validRating(m.tmdb) ? 'tmdb' : undefined;
	const awards = awardsFor(m, c).some(audienceAward);
	if (!source)
		return {
			value: awards ? 'HIGH' : 'UNKNOWN',
			source,
			qualified: [],
			reasons: [awards ? 'Verified audience award' : 'No valid rating and vote pair']
		};
	const r = m[source]!;
	const factor = regionFactor(m, c);
	let value: Audience = 'LOW';
	const qualified: string[] = [];
	const tests = [
		...c.thresholds[m.kind][source],
		...c.alternatives[m.kind][source].map((t) => ({ ...t, class: 'HIGH' as const }))
	];
	for (const t of tests) {
		const key = JSON.stringify([source, t.class, t.rating, t.votes, factor]);
		// Hysteresis only keeps a condition that was satisfied before.
		const retained = previous?.source === source && previous.qualified?.includes(key);
		if (
			r.value >= t.rating - (retained ? c.ratingHysteresis : 0) &&
			r.votes >= t.votes * factor * (retained ? 1 - c.voteHysteresis : 1)
		) {
			qualified.push(key);
			if (audienceRank[t.class] > audienceRank[value]) value = t.class;
		}
	}
	if (awards && audienceRank[value] < 2) value = 'HIGH';
	return {
		value,
		source,
		qualified,
		reasons: [
			`${source === 'imdb' ? 'IMDb' : 'TMDb'} ${r.value}/10 · ${r.votes.toLocaleString('en')} votes`,
			factor !== 1 ? `Regional vote multiplier ${factor}` : 'No regional adjustment',
			...(awards ? ['Verified audience award'] : [])
		]
	};
}
export function relevance(m: Metadata, c: Classification, now: number): Relevance {
	if (m.kind === 'movie') {
		const original = date(m.original);
		let release = date(m.digital) ?? date(m.physical) ?? original;
		// Late re-releases, restorations and new UHD editions never reset relevance.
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
	const status = m.status?.toLowerCase() ?? '';
	const ended = ['ended', 'canceled', 'cancelled', 'deleted'].includes(status);
	const continuing = ['continuing', 'returning series', 'in production', 'planned'].includes(
		status
	);
	const last = eps.filter((n) => n <= now).at(-1);
	const next = eps.find((n) => n > now);
	// Status alone never makes a series current.
	if (
		!ended &&
		((continuing && last != null && now - last <= c.activeDays * DAY) ||
			(next != null && next - now <= c.upcomingDays * DAY))
	)
		return 'ACTIVE';
	return ended || (m.episodes?.length && m.status) ? 'ESTABLISHED' : 'UNKNOWN';
}
export const storageClass = (hours?: number): Storage =>
	hours == null
		? 'UNKNOWN'
		: hours <= 15
			? 'SHORT'
			: hours <= 40
				? 'MEDIUM'
				: hours <= 60
					? 'LONG'
					: 'EXTENDED';
/** Estimated library size for a tier. Estimates only; never actual file size. */
export function estimate(c: Classification, kind: Kind, hours: number | undefined, tier: TierKey) {
	if (hours == null) return undefined;
	const gb = hours * c.tiers[tier].target;
	return kind === 'movie' ? Math.min(gb, c.maxMovieGB) : gb;
}
export function classify(
	m: Metadata,
	c: Classification,
	identity: string,
	now: number,
	previous?: AudienceState
) {
	const v = visual(m, c, c.overrides[identity]);
	const a = audience(m, c, previous);
	const rel = relevance(m, c, now);
	const hours = runtime(m);
	const cinematic: TierKey = m.kind === 'movie' ? 'movie_cinematic' : 'tv_cinematic';
	const cinematicGB = estimate(c, m.kind, hours, cinematic);
	// Uncertain runtime never qualifies for an automatic Cinematic upgrade.
	const withinBudget =
		m.kind === 'movie'
			? hours != null
			: hours != null && hours <= c.maxTVHours && cinematicGB! <= c.maxTVGB;
	return {
		visual: v.value,
		audience: a.value,
		ratingSource: a.source,
		relevance: rel,
		hours,
		storage: storageClass(hours),
		cinematicGB,
		withinBudget,
		visualAward: v.award,
		reasons: { visual: v.reasons, audience: a.reasons },
		audienceState: { value: a.value, source: a.source, qualified: a.qualified } as AudienceState
	};
}
export type Classified = ReturnType<typeof classify>;
/** Rule fields added to the Dynamic Profiles builder. */
export function classificationFacts(d: Classified) {
	return {
		visualClass: d.visual,
		audienceClass: d.audience,
		relevance: d.relevance,
		storageClass: d.storage,
		ratingSource: d.ratingSource?.toUpperCase(),
		runtimeHours: d.hours,
		cinematicGB: d.cinematicGB,
		cinematicBudget: d.withinBudget,
		visualAward: d.visualAward
	};
}

export type Confirmation = {
	initial?: boolean;
	target: number;
	elapsed: number;
	checked: number;
	paused: boolean;
	audience?: AudienceState;
};
/**
 * Confirmation periods. A changed recommendation restarts the count; incomplete
 * metadata pauses it and holds the current profile.
 */
export function stabilize(
	c: Classification,
	input: {
		target: number;
		current: number;
		incomplete: boolean;
		existing: boolean;
		audience?: AudienceState;
	},
	old: Confirmation | undefined,
	now: number
) {
	const { target, current, incomplete } = input;
	const same = old?.target === target;
	const elapsed =
		incomplete && old
			? old.elapsed
			: same
				? old!.elapsed + (!old!.paused ? Math.max(0, now - old!.checked) : 0)
				: 0;
	const rank = (id: number) => tierKeys.find((k) => c.tiers[k].profile === id && id > 0);
	const from = rank(current),
		to = rank(target);
	const upgrade = from && to ? c.tiers[to].rank > c.tiers[from].rank : false;
	// Unknown current tiers use the conservative downgrade delay.
	const initial = old?.initial ?? (!old && !input.existing);
	const days = initial ? c.initialDays : upgrade ? c.upgradeDays : c.downgradeDays;
	const required = days * DAY;
	const state: Confirmation = {
		initial: target === current ? false : initial,
		target: incomplete && old ? old.target : target,
		elapsed,
		checked: now,
		paused: incomplete,
		audience: incomplete ? old?.audience : input.audience
	};
	const waiting =
		target === current
			? ''
			: incomplete
				? 'Insufficient metadata · confirmation paused'
				: elapsed < required
					? `Pending confirmation · ${Math.ceil((required - elapsed) / DAY)} days left`
					: '';
	return {
		state,
		waiting,
		direction:
			target === current
				? 'unchanged'
				: !from || !to
					? 'unclassified'
					: upgrade
						? 'upgrade'
						: c.tiers[to].rank < c.tiers[from].rank
							? 'downgrade'
							: 'lateral',
		remainingDays: Math.max(0, (required - elapsed) / DAY)
	};
}

const finite = (n: unknown, min = 0, max = 1e8) =>
	typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
export function validateClassification(value: unknown): value is Classification {
	try {
		const c = value as Classification;
		if (
			!c ||
			c.version !== 2 ||
			!Number.isSafeInteger(c.baseline) ||
			typeof c.name !== 'string' ||
			!c.name.trim() ||
			c.name.length > 200 ||
			typeof c.confirm !== 'boolean'
		)
			return false;
		if (Object.keys(c.tiers).length !== tierKeys.length) return false;
		for (const key of tierKeys) {
			const p = c.tiers[key];
			if (
				!p ||
				typeof p.name !== 'string' ||
				!p.name.trim() ||
				p.name.length > 100 ||
				![720, 1080, 2160].includes(p.resolution) ||
				![p.min, p.target, p.max, p.rank].every((n) => finite(n, 0.01, 10000)) ||
				p.min > p.target ||
				p.target > p.max ||
				!Number.isSafeInteger(p.profile) ||
				p.profile < 0 ||
				(p.source != null &&
					(!Object.hasOwn(databases, p.source.database) ||
						typeof p.source.profile !== 'string' ||
						!p.source.profile.trim() ||
						p.source.profile.length > 200))
			)
				return false;
		}
		for (const kind of ['movie', 'tv'] as const) {
			for (const [id, g] of Object.entries(c.genres[kind]))
				if (
					!/^[1-9]\d*$/.test(id) ||
					typeof g.name !== 'string' ||
					!g.name.trim() ||
					!genreClasses.includes(g.class)
				)
					return false;
			for (const source of ['imdb', 'tmdb'] as const) {
				const t = c.thresholds[kind][source];
				if (!Array.isArray(t) || t.length > 10) return false;
				for (const x of [...t, ...c.alternatives[kind][source]])
					if (!finite(x.rating, 0, 10) || !finite(x.votes, 0)) return false;
				if (t.some((x) => !['EXCEPTIONAL', 'HIGH', 'NORMAL'].includes(x.class))) return false;
				if (c.alternatives[kind][source].length > 20) return false;
			}
		}
		if (!Array.isArray(c.keywords) || c.keywords.length > 1000) return false;
		for (const k of c.keywords)
			if (
				typeof k.name !== 'string' ||
				!k.name.trim() ||
				k.name.length > 100 ||
				typeof k.group !== 'string' ||
				k.group.length > 100 ||
				!keywordLevels.includes(k.level) ||
				!Array.isArray(k.genres) ||
				k.genres.some((g) => !Number.isSafeInteger(g) || g <= 0) ||
				(k.id != null && (!Number.isSafeInteger(k.id) || k.id <= 0)) ||
				(k.verified != null && typeof k.verified !== 'string')
			)
				return false;
		if (!Array.isArray(c.regions) || c.regions.length > 20) return false;
		for (const r of c.regions)
			if (
				!Array.isArray(r.languages) ||
				!Array.isArray(r.countries) ||
				[...r.languages, ...r.countries].some((x) => typeof x !== 'string' || x.length > 10) ||
				!finite(r.multiplier, 0.01, 1)
			)
				return false;
		if (!Array.isArray(c.awards) || c.awards.length > 5000) return false;
		for (const a of c.awards)
			if (
				!Number.isSafeInteger(a.tmdbId) ||
				a.tmdbId <= 0 ||
				!['movie', 'tv'].includes(a.kind) ||
				!(awardCategories as readonly string[]).includes(a.category) ||
				typeof a.source !== 'string' ||
				a.source.length > 500 ||
				typeof a.verified !== 'boolean'
			)
				return false;
		if (
			Object.values(c.overrides).some((v) => !visuals.includes(v)) ||
			Object.values(c.locks).some((v) => !Number.isSafeInteger(v) || v <= 0) ||
			Object.keys(c.overrides).length + Object.keys(c.locks).length > 100000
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
			'initialDays',
			'evaluationHours'
		] as const)
			if (!finite(c[k], 0, 100000)) return false;
		if (
			!finite(c.ratingHysteresis, 0, 2) ||
			!finite(c.voteHysteresis, 0, 0.99) ||
			c.evaluationHours < 1 ||
			c.newDays < 1
		)
			return false;
		const days = classificationDefaults().cacheDays;
		if (
			Object.keys(c.cacheDays).length !== Object.keys(days).length ||
			Object.keys(days).some((k) => !finite(c.cacheDays[k as keyof typeof days], 0.01, 3650))
		)
			return false;
		return true;
	} catch {
		return false;
	}
}
