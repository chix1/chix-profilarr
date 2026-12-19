import type { TierKey } from './classification.ts';
import type { FilterField } from '../upgrades/filters.ts';

export const types = {
	text: [
		'title',
		'originalTitle',
		'studio',
		'network',
		'language',
		'certification',
		'collection',
		'seriesType',
		'status',
		'instance',
		'root',
		'profile',
		'edition',
		'imdbId',
		'visualClass',
		'audienceClass',
		'relevance',
		'storageClass',
		'ratingSource'
	],
	list: [
		'genres',
		'keywords',
		'tags',
		'resolution',
		'videoCodec',
		'audioCodec',
		'hdr',
		'quality',
		'releaseGroup',
		'formats',
		'cast',
		'directors',
		'writers',
		'creators',
		'companies',
		'countries'
	],
	number: [
		'year',
		'ageDays',
		'runtime',
		'imdbRating',
		'imdbVotes',
		'tmdbRating',
		'tmdbVotes',
		'popularity',
		'rating',
		'votes',
		'metacritic',
		'rottenTomatoes',
		'trakt',
		'seasonCount',
		'episodeCount',
		'sizeGB',
		'averageEpisodeGB',
		'largestEpisodeGB',
		'mbPerMinute',
		'videoMbps',
		'score',
		'freeGB',
		'plays',
		'runtimeHours',
		'cinematicGB'
	],
	date: ['released', 'firstAired', 'lastAired', 'nextAiring', 'imported', 'added', 'lastWatched'],
	boolean: ['monitored', 'hasFile', 'watched', 'playing', 'cinematicBudget', 'visualAward']
} as const;
export type Field = (typeof types)[keyof typeof types][number];
export type Facts = Partial<Record<Field, string | number | boolean | string[]>>;
export type Condition = {
	field: Field;
	op: string;
	value: string;
	to?: string;
	unit?: 'days' | 'months' | 'years';
};
export type Group = { join: 'AND' | 'OR' | 'NOT'; children: (Condition | Group)[] };
export type Rule = {
	name: string;
	priority: number;
	/** Quality Profile ID. Ignored when a baseline tier is selected. */
	target: number;
	/** Logical baseline tier, resolved through the tier mapping. */
	tier?: TierKey;
	/** Baseline rule ID such as M02. Informational. */
	baseline?: string;
	when: Group;
	leave?: Group;
	enabled: boolean;
};
export const fields = Object.values(types).flat();
export const kind = (f: Field) =>
	Object.keys(types).find((k) =>
		(types[k as keyof typeof types] as readonly string[]).includes(f)
	)!;
const ops: Record<string, string[]> = {
	number: ['equals', 'does not equal', 'greater than', 'less than', 'between'],
	text: ['equals', 'does not equal', 'contains', 'includes any', 'excludes'],
	list: ['includes any', 'includes all', 'excludes', 'contains', 'equals', 'does not equal'],
	boolean: ['equals', 'does not equal'],
	date: ['within last', 'equals', 'before', 'after', 'between']
};
/** Classification fields: shown first in the builder, with their possible values. */
export const classificationFields: Field[] = [
	'visualClass',
	'audienceClass',
	'relevance',
	'storageClass',
	'ratingSource',
	'runtimeHours',
	'cinematicGB',
	'cinematicBudget',
	'visualAward'
];
export const choices: Partial<Record<Field, string[]>> = {
	visualClass: ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'],
	audienceClass: ['EXCEPTIONAL', 'HIGH', 'NORMAL', 'LOW', 'UNKNOWN'],
	relevance: ['NEW', 'ACTIVE', 'ESTABLISHED', 'UPCOMING', 'UNKNOWN'],
	storageClass: ['SHORT', 'MEDIUM', 'LONG', 'EXTENDED', 'UNKNOWN'],
	ratingSource: ['IMDB', 'TMDB']
};
const labels: Partial<Record<Field, string>> = {
	visualClass: 'Visual Class',
	audienceClass: 'Audience Class',
	relevance: 'Relevance',
	storageClass: 'Storage Class',
	ratingSource: 'Rating source',
	runtimeHours: 'Total runtime · hours',
	cinematicGB: 'Estimated Cinematic GB',
	cinematicBudget: 'Within Cinematic budget',
	visualAward: 'Verified visual award'
};
export function fieldSpec(f: Field): Pick<FilterField, 'label' | 'operators'> {
	return {
		label:
			labels[f] ??
			f
				.replace(/([a-z])([A-Z])/g, '$1 $2')
				.replace(/^./, (s) => s.toUpperCase())
				.replace('Imdb', 'IMDb')
				.replace('Tmdb', 'TMDB'),
		operators: [...ops[kind(f)], 'is available', 'is unknown'].map((id) => ({ id, label: id }))
	};
}
export function blankGroup(): Group {
	return { join: 'AND', children: [{ field: 'genres', op: 'includes any', value: '' }] };
}
export const csv = (s: string) =>
	s
		.split(',')
		.map((x) => x.trim().toLowerCase())
		.filter(Boolean);
export const known = (v: unknown) =>
	v != null &&
	(typeof v !== 'number' || Number.isFinite(v)) &&
	(typeof v !== 'string' || v.trim() !== '');
export function validGroup(g: Group, depth = 0): boolean {
	if (
		depth > 8 ||
		!['AND', 'OR', 'NOT'].includes(g.join) ||
		!Array.isArray(g.children) ||
		!g.children.length ||
		g.children.length > 50
	)
		return false;
	return g.children.every((c) => {
		if ('join' in c) return validGroup(c, depth + 1);
		if (!fields.includes(c.field) || !fieldSpec(c.field).operators.some((o) => o.id === c.op))
			return false;
		if (c.op.startsWith('is ')) return true;
		if (typeof c.value !== 'string' || !c.value.trim() || c.value.length > 2000) return false;
		const k = kind(c.field);
		if (c.op === 'within last')
			return (
				Number.isSafeInteger(+c.value) &&
				+c.value > 0 &&
				+c.value < 10000 &&
				['days', 'months', 'years'].includes(c.unit ?? 'days')
			);
		if (k === 'boolean') return ['true', 'false'].includes(c.value);
		if (k === 'text' || k === 'list') return csv(c.value).length > 0;
		const parse = k === 'date' ? Date.parse : Number;
		return (
			Number.isFinite(parse(c.value)) &&
			(c.op !== 'between' ||
				(typeof c.to === 'string' &&
					!!c.to.trim() &&
					parse(c.to) >= parse(c.value) &&
					Number.isFinite(parse(c.to))))
		);
	});
}
function past(now: number, amount: number, unit = 'days') {
	if (unit === 'days') return now - amount * 86400000;
	const d = new Date(now),
		day = d.getUTCDate();
	d.setUTCDate(1);
	d.setUTCMonth(d.getUTCMonth() - amount * (unit === 'years' ? 12 : 1));
	const end = new Date(d);
	end.setUTCMonth(end.getUTCMonth() + 1, 0);
	d.setUTCDate(Math.min(day, end.getUTCDate()));
	return d.getTime();
}
type Truth = boolean | null;
export function evaluate(c: Condition | Group, facts: Facts, now = Date.now()): Truth {
	if ('join' in c) {
		const vs = c.children.map((x) => evaluate(x, facts, now));
		if (!vs.length) return null;
		if (c.join === 'OR') return vs.includes(true) ? true : vs.includes(null) ? null : false;
		const all = vs.includes(false) ? false : vs.includes(null) ? null : true;
		return c.join === 'NOT' && all !== null ? !all : all;
	}
	const v = facts[c.field],
		k = kind(c.field);
	const available = known(v) && (k !== 'date' || Number.isFinite(Date.parse(String(v))));
	if (c.op === 'is available') return available;
	if (c.op === 'is unknown') return !available;
	if (!available) return null;
	if (k === 'number' || k === 'date') {
		const date = k === 'date';
		const n = date ? Date.parse(String(v)) : Number(v);
		if (c.op === 'within last') return n <= now && n >= past(now, +c.value, c.unit);
		const parse = (s: string) => (date ? Math.floor(Date.parse(s) / 86400000) : Number(s));
		const a = parse(String(v)),
			b = parse(c.value);
		switch (c.op) {
			case 'greater than':
			case 'after':
				return a > b;
			case 'less than':
			case 'before':
				return a < b;
			case 'between':
				return a >= b && a <= parse(c.to!);
			case 'equals':
				return a === b;
			case 'does not equal':
				return a !== b;
			default:
				return null;
		}
	}
	const list = (Array.isArray(v) ? v : [v]).map((x) => String(x).toLowerCase().trim());
	const value = c.value.trim().toLowerCase(),
		needle = csv(value);
	switch (c.op) {
		case 'equals':
			return list.includes(value);
		case 'does not equal':
			return !list.includes(value);
		case 'contains':
			return list.some((x) => x.includes(value));
		case 'includes any':
			return needle.some((x) => list.includes(x));
		case 'includes all':
			return needle.every((x) => list.includes(x));
		case 'excludes':
			return !needle.some((x) => list.includes(x));
		default:
			return null;
	}
}
export function decide(
	facts: Facts,
	current: number,
	rules: Rule[],
	fallback: number,
	now = Date.now()
) {
	const ordered = rules.filter((r) => r.enabled).sort((a, b) => b.priority - a.priority);
	const held = ordered.find(
		(r) => r.target === current && r.leave && evaluate(r.leave, facts, now) !== true
	);
	if (held)
		return {
			target: current,
			reason: `Hold · ${held.name} exit conditions not satisfied`,
			rule: held
		};
	for (const r of ordered) {
		if (r.target === current && r.leave) continue;
		const result = evaluate(r.when, facts, now);
		if (result === null)
			return { target: current, reason: `Unknown metadata · ${r.name}`, rule: undefined };
		if (result) return { target: r.target, reason: `${r.name} · priority ${r.priority}`, rule: r };
	}
	return {
		target: fallback || current,
		reason: fallback ? 'Fallback' : 'No match',
		rule: undefined
	};
}
/** Every enabled rule in evaluation order with its result, for the decision explanation. */
export function explain(facts: Facts, rules: Rule[], now = Date.now()) {
	return rules
		.filter((r) => r.enabled)
		.sort((a, b) => b.priority - a.priority)
		.map((r) => ({ name: r.name, id: r.baseline, result: evaluate(r.when, facts, now) }));
}
