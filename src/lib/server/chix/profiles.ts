import { sizeBand } from '$shared/chix/profileReview.ts';
import { db } from '$db/db.ts';
import { csv, decide } from '$shared/chix/rules.ts';
import type { Settings } from '$shared/chix/settings.ts';
import type { ArrInstance } from '$db/queries/arrInstances.ts';
import type { Arr, Title, Library } from './library.ts';
import {
	budget,
	day,
	ensure,
	finish,
	history,
	hour,
	newTitle,
	paused,
	put,
	state,
	writable,
	type Entry
} from './store.ts';
import { cache as upstream } from '$cache/cache.ts';
import { classifyLibrary, estimated, identityOf, stability, tierOf } from './classification.ts';
import { effective } from './tiers.ts';
import type { TierKey } from '$shared/chix/classification.ts';
import { decisionClosed, type Decision } from '$shared/chix/control.ts';

export function excluded(t: Title, s: Settings) {
	if (s.locked.includes(t.id)) return 'Manually locked';
	const tags = csv(s.excludedTags),
		roots = csv(s.excludedRoots);
	if (
		tags.length &&
		(!Array.isArray(t.facts.tags) || t.facts.tags.some((x) => tags.includes(x.toLowerCase())))
	)
		return 'Excluded or unknown tags';
	if (
		roots.length &&
		(!t.facts.root ||
			roots.some((x) =>
				(String(t.facts.root).toLowerCase() + '/').startsWith(x.replace(/\/$/, '') + '/')
			))
	)
		return 'Excluded or unknown root';
	if (!t.external) return 'Missing external ID';
	return '';
}
export function guard(
	t: Title,
	s: Settings,
	changes: Entry[],
	target: number,
	now: number,
	manual = false
) {
	const block = excluded(t, s);
	if (block) return block;
	if (target === t.current) return 'Already assigned';
	if (manual) return '';
	const last = changes[0];
	// A second closed cycle requires an explicit override, even months later.
	const lastManual = changes.findIndex((e) => e.detail === 'Manual override');
	const automatic = lastManual < 0 ? changes : changes.slice(0, lastManual);
	if (automatic.filter((e) => e.previous === target).length >= 2)
		return 'Repeated cycle · manual review required';
	if (last && last.status !== 'applied') return 'Review unresolved assignment';
	if (last && last.target !== t.current) return 'External profile change · review manually';
	if (last && now - last.time < s.cooldownHours * hour) return 'Minimum interval';
	if (
		changes.some(
			(e) => e.previous === target && now - e.time < Math.max(30 * day, 2 * s.cooldownHours * hour)
		)
	)
		return 'Switch-back protection';
	return '';
}
export type Approval = { id: number; external: string; current: number; target: number };
/** `added` evaluates newly added titles, which have their own lane outside the daily limit. */
export function preview(id: number, lib: Library, s: Settings, persist = false, added = false) {
	const now = Date.now();
	// Unmapped tiers use their database default when it resolves in this Arr instance.
	const c = effective(id, s.classification, lib.profiles);
	const infos = classifyLibrary(id, lib, c, persist);
	const stable = stability(id);
	// Baseline tiers resolve through this instance's mapping. -1 marks an unmapped tier.
	const rules = s.rules.map((r) => (r.tier ? { ...r, target: c.tiers[r.tier].profile || -1 } : r));
	const changes = db.query<Entry>(
		"SELECT * FROM chix_history WHERE instance=? AND kind='profile' AND status!='dismissed' ORDER BY id DESC",
		id
	);
	const byItem = new Map<number, Entry[]>();
	for (const e of changes) {
		const rows = byItem.get(e.item) ?? [];
		rows.push(e);
		byItem.set(e.item, rows);
	}
	const remaining = added ? 1 : s.perDay - budget(id, 'profile');
	const decisions = s.lockDecisions
		? state<Record<string, Decision>>(id, 'control:decisions', {})
		: {};
	const stop = paused()
		? 'Global pause'
		: !s.enabled
			? 'Instance excluded'
			: remaining <= 0
				? 'Daily limit'
				: '';
	const profiles = new Map(lib.profiles.map((p) => [p.id, p.name]));
	const rows = lib.items.map((t) => {
		const info = infos.get(t.id);
		const identity = identityOf(t);
		const lock = c.locks[identity];
		const decision = lock
			? { target: lock, reason: 'Manual profile lock', rule: undefined }
			: decide(t.facts, t.current, rules, s.fallback, now);
		let target = decision.target;
		const tier: TierKey | undefined = decision.rule?.tier ?? tierOf(c, target);
		const unmapped = target === -1;
		if (unmapped) target = t.current;
		const history = byItem.get(t.id) ?? [];
		// Confirmation periods apply to decisions by rules that target a tier, and to
		// titles currently in a tier. A manual lock is already confirmed.
		const confirmation =
			c.confirm && !lock && (decision.rule?.tier || tierOf(c, t.current))
				? stable.check(c, t, info, target, !!info?.error)
				: undefined;
		const blocked =
			stop ||
			(unmapped ? 'Unmapped tier · map ' + c.tiers[tier!].name + ' to a profile' : '') ||
			(!profiles.has(target) || !profiles.has(t.current) ? 'Unknown profile' : '') ||
			(info?.error && target !== t.current ? info.error : '') ||
			(!lock && target !== t.current && decisionClosed(decisions[identity], now)
				? decisions[identity].due
					? 'Decision locked until one year after premiere'
					: 'Decision locked'
				: '') ||
			guard(t, s, history, target, now);
		const currentTier = tierOf(c, t.current);
		const rank = (k?: TierKey) => (k ? c.tiers[k].rank : undefined);
		const direction =
			target === t.current && !unmapped
				? 'unchanged'
				: rank(tier) == null || rank(currentTier) == null
					? 'unclassified'
					: rank(tier)! > rank(currentTier)!
						? 'upgrade'
						: rank(tier)! < rank(currentTier)!
							? 'downgrade'
							: 'lateral';
		return {
			id: t.id,
			title: t.title,
			external: t.external,
			current: t.current,
			target,
			reason: decision.reason,
			rule: decision.rule?.baseline ?? (lock ? 'Lock' : decision.rule ? decision.rule.name : ''),
			tier: tier ? c.tiers[tier].name : undefined,
			unmapped,
			error: info?.error,
			decided: !!(lock || decision.rule),
			sizeBand: sizeBand(
				t.facts.sizeGB,
				info?.classified.hours,
				tier ? c.tiers[tier] : undefined,
				tier?.startsWith('movie_') ? c.maxMovieGB : undefined
			),
			blocked,
			waiting: blocked || !confirmation ? '' : confirmation.waiting,
			direction,
			locked: s.locked.includes(t.id),
			profileLock: lock,
			override: c.overrides[identity],
			visual: info?.classified.visual,
			audience: info?.classified.audience,
			relevance: info?.classified.relevance,
			storage: info?.classified.storage,
			hours: info?.classified.hours,
			currentGB: typeof t.facts.sizeGB === 'number' ? t.facts.sizeGB : undefined,
			estimatedGB: estimated(c, info, tier),
			facts: t.facts,
			source: t.source,
			warnings: t.warnings,
			previous: history[0]?.previous
		};
	});
	if (persist && c.confirm) stable.persist();
	if (persist) put(id, 'dynamic:summary', { time: now, ...summary(rows) });
	return rows;
}
export type Row = ReturnType<typeof preview>[number];
export function summary(rows: Row[]) {
	const counts: Record<string, number> = {};
	for (const r of rows) {
		const key = r.tier ?? 'Other profile';
		counts[key] = (counts[key] ?? 0) + 1;
	}
	const known = rows.filter((r) => r.currentGB != null && r.estimatedGB != null);
	return {
		total: rows.length,
		profiles: counts,
		currentGB: rows.reduce((n, r) => n + (r.currentGB ?? 0), 0),
		estimatedGB: known.reduce((n, r) => n + r.estimatedGB!, 0),
		differenceGB: known.reduce((n, r) => n + r.estimatedGB! - r.currentGB!, 0),
		estimatedTitles: known.length,
		upgrades: rows.filter((r) => r.direction === 'upgrade').length,
		downgrades: rows.filter((r) => r.direction === 'downgrade').length,
		unchanged: rows.filter((r) => r.direction === 'unchanged').length,
		locked: rows.filter((r) => r.locked || r.profileLock).length,
		insufficient: rows.filter(
			(r) =>
				[r.visual, r.audience, r.relevance].includes('UNKNOWN') ||
				r.waiting.startsWith('Insufficient') ||
				r.warnings.length
		).length,
		unmapped: rows.filter((r) => r.unmapped).length,
		pending: rows.filter((r) => r.waiting.startsWith('Pending')).length
	};
}
export async function assign(
	a: ArrInstance,
	c: Arr,
	s: Settings,
	lib: Library,
	approved?: Approval[],
	manual = false,
	added = false
) {
	writable(a.id, s);
	const proposals = preview(a.id, lib, s, false, added);
	const limit = added ? 1 : Math.min(s.perRun, s.perDay - budget(a.id, 'profile'));
	if (approved) ensure(approved.length <= limit, 'Selection exceeds run or daily limit.');
	// Automatic runs wait for confirmation periods. A selection in Preview is the explicit confirmation.
	const requests =
		approved ?? proposals.filter((p) => !p.blocked && !p.waiting).slice(0, Math.max(0, limit));
	ensure(new Set(requests.map((r) => r.id)).size === requests.length, 'Duplicate selection.');
	const lookup = new Map(lib.items.map((t) => [t.id, t]));
	const decisions = new Map(proposals.map((p) => [p.id, p]));
	const outcome: string[] = [];
	for (const req of requests) {
		const t = lookup.get(req.id);
		const p = decisions.get(req.id);
		if (
			!t ||
			!p ||
			t.external !== req.external ||
			t.current !== req.current ||
			req.target === t.current ||
			(!manual && (p.blocked || p.target !== req.target)) ||
			excluded(t, s) ||
			!lib.profiles.some((q) => q.id === req.target)
		) {
			outcome.push(`Skipped #${req.id} · changed or ineligible`);
			continue;
		}
		const movie = a.type === 'radarr';
		const base = movie ? '/api/v3/movie' : '/api/v3/series';
		const read = () =>
			c.get<{ qualityProfileId: number; tmdbId?: number; imdbId?: string; tvdbId?: number }>(
				base + '/' + t.id
			);
		const live = await read();
		const ext = movie
			? live.tmdbId
				? 'tmdb:' + live.tmdbId
				: live.imdbId
			: live.tvdbId
				? 'tvdb:' + live.tvdbId
				: live.imdbId;
		if (ext !== req.external || live.qualityProfileId !== t.current) {
			outcome.push(`${t.title} changed · refresh`);
			continue;
		}
		writable(a.id, s);
		ensure(added || budget(a.id, 'profile') < s.perDay, 'Daily limit reached.');
		const reason = manual ? 'Manual override' : added ? newTitle + p.reason : p.reason;
		const log = history(a.id, t, 'profile', 'pending', reason, {
			previous: t.current,
			target: req.target
		});
		try {
			await c.put(base + '/editor', {
				[movie ? 'movieIds' : 'seriesIds']: [t.id],
				qualityProfileId: req.target
			});
			ensure((await read()).qualityProfileId === req.target, 'Assignment unverified');
			finish(log, 'applied', reason);
			outcome.push(`${t.title} · assigned`);
		} catch {
			finish(log, 'uncertain', 'Verify the live profile before overriding.');
			outcome.push(`${t.title} · verify in Arr`);
			break;
		} finally {
			db.execute("DELETE FROM chix_cache WHERE instance=? AND key='library'", a.id);
			upstream.delete(`library:${a.id}`);
		}
	}
	return outcome;
}
