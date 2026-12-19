// Adds Visual, Audience, Relevance and Storage Class to each title's rule facts,
// and keeps the confirmation state that stabilizes Dynamic Profiles decisions.
import {
	classificationFacts,
	classify,
	estimate,
	runtime,
	stabilize,
	tierKeys,
	validRating,
	type Classification,
	type Classified,
	type Confirmation,
	type Metadata,
	type TierKey
} from '$shared/chix/classification.ts';
import type { Facts } from '$shared/chix/rules.ts';
import type { Library, Title } from './library.ts';
import { combine, fromArr } from './metadata.ts';
import { put, state } from './store.ts';

export type Info = {
	identity: string;
	classified: Classified;
	metadata: Metadata;
	error?: string;
};
export const identityOf = (t: Pick<Title, 'external' | 'id'>) => t.external || 'arr:' + t.id;
function missing(now: Metadata, before: Metadata) {
	if (!now.genres?.length && before.genres?.length) return 'genres';
	if (!validRating(now.imdb) && validRating(before.imdb)) return 'IMDb rating';
	if (!validRating(now.imdb) && !validRating(now.tmdb) && validRating(before.tmdb))
		return 'TMDB rating';
	if (runtime(before) != null && runtime(now) == null) return 'runtime';
	return '';
}
/**
 * Classifies every title and writes the classification fields into its facts.
 * When essential metadata that was available before disappears, the last valid
 * metadata is kept and the title is flagged so no change is made on its basis.
 */
export function classifyLibrary(id: number, lib: Library, c: Classification, persist = false) {
	const now = Date.now();
	const decisions = state<Record<string, Confirmation>>(id, 'stability:decisions', {});
	const out = new Map<number, Info>();
	for (const t of lib.items) {
		const identity = identityOf(t);
		const arr = t.meta ?? fromArr(t.external.startsWith('tvdb:') ? 'tv' : 'movie', {});
		let m = combine(arr, t.tmdb);
		let error = t.warnings.includes('TMDB pending or unavailable')
			? 'TMDB metadata pending · holding current profile'
			: undefined;
		const before = state<Metadata | null>(id, 'classification:metadata:' + identity, null);
		const lost = before ? missing(m, before) : '';
		if (lost) {
			error = `Previously available ${lost} is missing · keeping last valid metadata`;
			m = before!;
		}
		const classified = classify(m, c, identity, now, decisions[identity]?.audience);
		const values = classificationFacts(classified) as Facts;
		for (const [k, v] of Object.entries(values)) {
			t.facts[k as keyof Facts] = v as never;
			t.source[k] = 'Classification';
		}
		if (persist && !error) put(id, 'classification:metadata:' + identity, m);
		out.set(t.id, { identity, classified, metadata: m, error });
	}
	return out;
}
export const tierOf = (c: Classification, profile: number) =>
	profile > 0 ? tierKeys.find((k) => c.tiers[k].profile === profile) : undefined;
/** Confirmation periods across restarts. Persisted only by evaluations, never by draft previews. */
export function stability(id: number) {
	const decisions = state<Record<string, Confirmation>>(id, 'stability:decisions', {});
	const since = state<number | null>(id, 'stability:since', null);
	const next = { ...decisions };
	return {
		check(
			c: Classification,
			t: Title,
			info: Info | undefined,
			target: number,
			incomplete: boolean
		) {
			const identity = identityOf(t);
			const added = Date.parse(String(t.facts.added ?? ''));
			// Titles already in the library when stability began use the ordinary waits.
			const existing = since == null || !Number.isFinite(added) || added <= since;
			const r = stabilize(
				c,
				{
					target,
					current: t.current,
					incomplete,
					existing,
					audience: info?.classified.audienceState
				},
				decisions[identity],
				Date.now()
			);
			next[identity] = r.state;
			return r;
		},
		persist() {
			put(id, 'stability:decisions', next);
			if (since == null) put(id, 'stability:since', Date.now());
			put(id, 'stability:lastEvaluation', Date.now());
		}
	};
}
export function estimated(c: Classification, info: Info | undefined, tier?: TierKey) {
	return tier && info ? estimate(c, info.metadata.kind, info.classified.hours, tier) : undefined;
}
