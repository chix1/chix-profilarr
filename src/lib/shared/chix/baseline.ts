// Chix – Adaptive Quality v1 shipped as ordinary, editable Dynamic Profiles rules.
import type { Condition, Field, Group, Rule } from './rules.ts';
import {
	BASELINE_VERSION,
	classificationDefaults,
	type Classification,
	type Kind,
	type TierKey
} from './classification.ts';

const is = (field: Field, value: string): Condition => ({
	field,
	op: 'includes any',
	value
});
const hours = (max: number): Condition => ({
	field: 'runtimeHours',
	op: 'between',
	value: '0',
	to: String(max)
});
const budget: Condition = { field: 'cinematicBudget', op: 'equals', value: 'true' };
const all = (...children: Condition[]): Group => ({ join: 'AND', children });
// Always true: classification fields are present whenever classification ran.
const any = all({ field: 'visualClass', op: 'is available', value: '' });
const NEWISH = 'NEW, UPCOMING';
const CURRENT = 'NEW, ACTIVE, UPCOMING';
const NORMAL_UP = 'NORMAL, HIGH, EXCEPTIONAL';
type Row = [id: string, label: string, tier: TierKey, when: Group];
const movie: Row[] = [
	[
		'M02',
		'High visual · Exceptional audience',
		'movie_cinematic',
		all(is('visualClass', 'HIGH'), is('audienceClass', 'EXCEPTIONAL'))
	],
	[
		'M03',
		'High visual · High audience · Visual award',
		'movie_cinematic',
		all(is('visualClass', 'HIGH'), is('audienceClass', 'HIGH, EXCEPTIONAL'), {
			field: 'visualAward',
			op: 'equals',
			value: 'true'
		})
	],
	[
		'M04',
		'High visual · High audience',
		'movie_premium',
		all(is('visualClass', 'HIGH'), is('audienceClass', 'HIGH'))
	],
	[
		'M05',
		'High visual · New or upcoming',
		'movie_premium',
		all(is('visualClass', 'HIGH'), is('relevance', NEWISH))
	],
	[
		'M06',
		'Medium visual · Exceptional audience',
		'movie_premium',
		all(is('visualClass', 'MEDIUM'), is('audienceClass', 'EXCEPTIONAL'))
	],
	[
		'M07',
		'Medium visual · New or upcoming',
		'movie_premium',
		all(is('visualClass', 'MEDIUM'), is('relevance', NEWISH))
	],
	['M08', 'High visual · Remaining', 'movie_standard', all(is('visualClass', 'HIGH'))],
	[
		'M09',
		'Medium visual · Normal audience or higher',
		'movie_standard',
		all(is('visualClass', 'MEDIUM'), is('audienceClass', NORMAL_UP))
	],
	[
		'M10',
		'Low visual · High audience or higher',
		'movie_standard',
		all(is('visualClass', 'LOW'), is('audienceClass', 'HIGH, EXCEPTIONAL'))
	],
	[
		'M11',
		'Low visual · New or upcoming',
		'movie_standard',
		all(is('visualClass', 'LOW'), is('relevance', NEWISH))
	],
	['M12', 'Unknown visual', 'movie_standard', all(is('visualClass', 'UNKNOWN'))],
	['M13', 'Unknown audience', 'movie_standard', all(is('audienceClass', 'UNKNOWN'))],
	['M14', 'Unknown relevance', 'movie_standard', all(is('relevance', 'UNKNOWN'))],
	['M15', 'Remaining', 'movie_compact', any]
];
const tv: Row[] = [
	['T02', 'Low visual', 'tv_compact', all(is('visualClass', 'LOW'))],
	[
		'T03',
		'High visual · Exceptional audience · ≤ 60 h',
		'tv_cinematic',
		all(is('visualClass', 'HIGH'), is('audienceClass', 'EXCEPTIONAL'), hours(60), budget)
	],
	[
		'T04',
		'High visual · High audience · ≤ 40 h',
		'tv_cinematic',
		all(is('visualClass', 'HIGH'), is('audienceClass', 'HIGH'), hours(40), budget)
	],
	[
		'T05',
		'High visual · New, active or upcoming · ≤ 40 h',
		'tv_cinematic',
		all(is('visualClass', 'HIGH'), is('relevance', CURRENT), hours(40), budget)
	],
	[
		'T06',
		'High visual · Normal audience or higher · ≤ 15 h',
		'tv_cinematic',
		all(is('visualClass', 'HIGH'), is('audienceClass', NORMAL_UP), hours(15), budget)
	],
	['T07', 'High visual · Remaining', 'tv_standard', all(is('visualClass', 'HIGH'))],
	[
		'T08',
		'Medium visual · Normal audience or higher',
		'tv_standard',
		all(is('visualClass', 'MEDIUM'), is('audienceClass', NORMAL_UP))
	],
	[
		'T09',
		'Medium visual · New, active or upcoming',
		'tv_standard',
		all(is('visualClass', 'MEDIUM'), is('relevance', CURRENT))
	],
	['T10', 'Unknown visual', 'tv_standard', all(is('visualClass', 'UNKNOWN'))],
	['T11', 'Unknown audience', 'tv_standard', all(is('audienceClass', 'UNKNOWN'))],
	['T12', 'Unknown relevance', 'tv_standard', all(is('relevance', 'UNKNOWN'))],
	['T13', 'Remaining', 'tv_compact', any]
];
export const kindOf = (type?: string): Kind => (type === 'sonarr' ? 'tv' : 'movie');
/** Priorities leave gaps of ten so own rules can be placed in between. */
export function baselineRules(kind: Kind): Rule[] {
	const rows = kind === 'movie' ? movie : tv;
	return rows.map(([id, label, tier, when], i) => ({
		name: `${id} · ${label}`,
		baseline: id,
		priority: (rows.length - i) * 10,
		target: 0,
		tier,
		when: structuredClone(when),
		enabled: true
	}));
}
/** Restores the shipped rules and values. Mappings, overrides and locks are kept. */
export function resetToBaseline(kind: Kind, current?: Classification) {
	const c = classificationDefaults();
	if (current) {
		for (const k of Object.keys(c.tiers) as TierKey[])
			c.tiers[k].profile = current.tiers[k]?.profile ?? 0;
		c.overrides = current.overrides;
		c.locks = current.locks;
		// Keep verified keyword IDs; they are facts about TMDb, not tuning.
		const ids = new Map(current.keywords.filter((k) => k.id).map((k) => [k.name, k]));
		for (const k of c.keywords) {
			const v = ids.get(k.name);
			if (v) Object.assign(k, { id: v.id, verified: v.verified });
		}
	}
	return { rules: baselineRules(kind), classification: c };
}
export const usesBaseline = (rules: Rule[]) => rules.some((r) => r.baseline);
export type Exported = {
	format: 'chix-dynamic-profiles';
	version: 1;
	baseline: number;
	kind: Kind;
	rules: Rule[];
	classification: Classification;
};
/** Profile IDs are instance specific, so mappings, locks and direct targets stay behind. */
export function exportConfiguration(kind: Kind, rules: Rule[], c: Classification): Exported {
	const classification = structuredClone(c);
	for (const t of Object.values(classification.tiers)) t.profile = 0;
	classification.locks = {};
	classification.overrides = {};
	return {
		format: 'chix-dynamic-profiles',
		version: 1,
		baseline: BASELINE_VERSION,
		kind,
		rules: structuredClone(rules),
		classification
	};
}
export function importConfiguration(value: unknown, kind: Kind, current: Classification) {
	const v = value as Exported;
	if (!v || v.format !== 'chix-dynamic-profiles' || v.version !== 1 || !Array.isArray(v.rules))
		throw new Error('Not a Chix Dynamic Profiles export.');
	if (v.kind !== kind)
		throw new Error(`This export is for ${v.kind === 'tv' ? 'Sonarr' : 'Radarr'}.`);
	const classification = structuredClone(v.classification);
	for (const k of Object.keys(current.tiers) as TierKey[])
		if (classification.tiers?.[k]) classification.tiers[k].profile = current.tiers[k].profile;
	classification.locks = current.locks;
	classification.overrides = current.overrides;
	return { rules: v.rules, classification };
}
