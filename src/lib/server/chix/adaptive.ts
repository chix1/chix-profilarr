import { baseline, validateAdaptive } from '$shared/chix/adaptive-config.ts';
import {
	evaluate,
	validRating,
	runtime,
	stabilize,
	type Config,
	type Confirmation,
	type Metadata
} from '$shared/chix/adaptive.ts';
import { state, put, ensure, history, settings } from './store.ts';
import type { Library } from './library.ts';
import { fromTitle } from './adaptive-metadata.ts';
export type Saved = { config: Config; revision: number };
export function adaptiveSettings(id: number): Saved {
	const saved = state<Saved | null>(id, 'adaptive:config', null);
	if (saved) return saved;
	const seeded = { config: baseline(), revision: 0 };
	put(id, 'adaptive:config', seeded);
	return seeded;
}
export function saveAdaptive(id: number, config: Config, revision: number) {
	ensure(
		validateAdaptive(config),
		'Invalid adaptive configuration. Check profile budgets, rules and thresholds.'
	);
	const old = adaptiveSettings(id);
	ensure(old.revision === revision, 'Adaptive settings changed. Reload first.');
	if (!old.config.enabled && config.enabled) put(id, 'adaptive:activation', Date.now());
	put(id, 'adaptive:config', { config, revision: revision + 1 });
	history(
		id,
		{ id: 0, title: config.name },
		'adaptive',
		'saved',
		`Configuration revision ${revision + 1}`
	);
}
export function adaptivePreview(
	id: number,
	lib: Library,
	c = adaptiveSettings(id).config,
	metadata?: Map<number, Metadata>,
	persist = false
) {
	const saved = adaptiveSettings(id),
		now = Date.now();
	const s = settings(id).config;
	const states = state<Record<string, Confirmation>>(id, 'adaptive:decisions', {});
	const next = { ...states };
	const rows = lib.items.map((t) => {
		const identity = t.external || String(t.id),
			old = states[identity];
		const m =
			metadata?.get(t.id) ?? state<Metadata>(id, 'adaptive:evaluation:' + identity, fromTitle(t));
		// Never downgrade when an essential previously observed field disappears.
		const previous = state<Metadata | null>(id, 'adaptive:metadata:' + identity, null);
		if (
			previous &&
			((!m.genres?.length && previous.genres?.length) ||
				(!validRating(m.imdb) && validRating(previous.imdb)) ||
				(runtime(previous) != null && runtime(m) == null) ||
				(!m.imdb && !m.tmdb && (previous.imdb || previous.tmdb)))
		)
			m.error = 'Previously available metadata is missing';
		const d = evaluate(m, c, identity, now, old?.audience);
		const added = Date.parse(String(t.facts.added ?? ''));
		const existing = !Number.isFinite(added) || added <= state(id, 'adaptive:activation', now);
		const confirmation = stabilize(d, c, old, now, t.current, existing, saved.revision);
		let blocked = confirmation.blocked;
		if (s.locked.includes(t.id)) blocked = 'Manual profile lock';
		if (d.mapped && !lib.profiles.some((p) => p.id === d.mapped))
			blocked = 'Mapped profile no longer exists';
		if (!c.enabled) blocked = 'Baseline disabled';
		if (persist) {
			put(id, 'adaptive:trace:' + identity, {
				time: now,
				revision: saved.revision,
				rule: d.rule,
				target: d.target,
				reasons: d.reasons,
				trace: d.trace
			});
			put(id, 'adaptive:evaluation:' + identity, m);
			next[identity] = confirmation.state;
			if (!m.error) put(id, 'adaptive:metadata:' + identity, m);
		}
		const currentKey = (Object.keys(c.mappings) as (keyof Config['profiles'])[]).find(
			(k) => c.mappings[k] === t.current
		);
		const direction =
			d.mapped === t.current
				? 'unchanged'
				: currentKey
					? c.profiles[d.target].rank > c.profiles[currentKey].rank
						? 'upgrade'
						: c.profiles[d.target].rank < c.profiles[currentKey].rank
							? 'downgrade'
							: 'lateral'
					: 'unclassified';
		return {
			...d,
			id: t.id,
			title: t.title,
			external: t.external,
			current: t.current,
			targetId: d.mapped ?? t.current,
			blocked,
			remainingDays: confirmation.remainingDays,
			direction
		};
	});
	if (persist) {
		put(id, 'adaptive:decisions', next);
		put(id, 'adaptive:lastEvaluation', now);
	}
	return rows;
}
export function adaptiveApplied(id: number, external: string, target: number) {
	const states = state<Record<string, Confirmation>>(id, 'adaptive:decisions', {});
	const v = states[external];
	if (v) {
		v.initial = false;
		v.current = target;
		v.applied = v.target;
		put(id, 'adaptive:decisions', states);
	}
}
export function adaptiveSummary(rows: ReturnType<typeof adaptivePreview>) {
	const counts: Record<string, number> = {};
	for (const r of rows) counts[r.target] = (counts[r.target] ?? 0) + 1;
	const known = rows.filter((r) => r.currentGB != null && r.estimatedGB != null);
	return {
		total: rows.length,
		profiles: counts,
		upgrades: rows.filter((r) => r.direction === 'upgrade').length,
		downgrades: rows.filter((r) => r.direction === 'downgrade').length,
		unclassified: rows.filter((r) => r.direction === 'unclassified').length,
		currentGB: rows.reduce((n, r) => n + (r.currentGB ?? 0), 0),
		estimatedGB: known.reduce((n, r) => n + r.estimatedGB!, 0),
		differenceGB: known.reduce((n, r) => n + r.differenceGB!, 0),
		estimatedTitles: known.length,
		unmapped: rows.filter((r) => !r.mapped || r.blocked === 'Mapped profile no longer exists')
			.length,
		locked: rows.filter((r) => r.locked || r.blocked === 'Manual profile lock').length,
		insufficient: rows.filter(
			(r) => r.metadata.error || [r.visual, r.audience, r.relevance].includes('UNKNOWN')
		).length,
		pending: rows.filter((r) => r.blocked === 'Pending confirmation').length,
		unchanged: rows.filter((r) => r.mapped === r.current).length
	};
}
