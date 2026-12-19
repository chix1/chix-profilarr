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
	paused,
	writable,
	type Entry
} from './store.ts';
import { cache as upstream } from '$cache/cache.ts';
import { adaptiveSettings, adaptivePreview, adaptiveApplied } from './adaptive.ts';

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
export function preview(id: number, lib: Library, s: Settings) {
	const now = Date.now();
	const adaptive = adaptiveSettings(id).config;
	const decisions = adaptive.enabled
		? new Map(adaptivePreview(id, lib).map((r) => [r.id, r]))
		: undefined;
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
	const pending = new Set(
		db
			.query<{ item: number }>(
				"SELECT item FROM chix_history WHERE instance=? AND kind='replacement' AND status IN ('pending','submitted','uncertain')",
				id
			)
			.map((e) => e.item)
	);
	const remaining = s.perDay - budget(id, 'profile');
	const stop = paused()
		? 'Global pause'
		: !s.enabled
			? 'Instance excluded'
			: remaining <= 0
				? 'Daily limit'
				: '';
	const profiles = new Map(lib.profiles.map((p) => [p.id, p.name]));
	const protectedFiles = new Map(
		db
			.query<{ identity: string; status: string }>(
				'SELECT identity,status FROM chix_media WHERE instance=?',
				id
			)
			.map((r) => [r.identity, r.status])
	);
	return lib.items.map((t) => {
		const decision = decisions?.get(t.id);
		const { target, reason } = decision
			? { target: decision.targetId, reason: `${decision.rule} · ${decision.target}` }
			: decide(t.facts, t.current, s.rules, s.fallback, now);
		const status = s.protect
			? t.files.length
				? t.files.map((f) => protectedFiles.get(f.identity) ?? 'unverified')
				: ['no media']
			: ['off'];
		const changes = byItem.get(t.id) ?? [];
		const blocked =
			stop ||
			decision?.blocked ||
			(pending.has(t.id) ? 'Replacement in progress' : '') ||
			(!profiles.has(target) || !profiles.has(t.current) ? 'Unknown profile' : '') ||
			guard(t, s, changes, target, now);
		return {
			id: t.id,
			title: t.title,
			external: t.external,
			current: t.current,
			target,
			reason,
			blocked,
			locked: s.locked.includes(t.id),
			subtitle: [...new Set(status)].join(', '),
			facts: t.facts,
			source: t.source,
			warnings: t.warnings,
			seasons: [...new Set(t.episodes.filter((e) => e.hasFile).map((e) => e.seasonNumber))],
			previous: changes[0]?.previous
		};
	});
}
export async function assign(
	a: ArrInstance,
	c: Arr,
	s: Settings,
	lib: Library,
	approved?: Approval[],
	manual = false
) {
	writable(a.id, s);
	const adaptive = adaptiveSettings(a.id).config;
	if (!approved && adaptive.enabled && !adaptive.automatic) return [];
	const proposals = preview(a.id, lib, s);
	const limit = Math.min(s.perRun, s.perDay - budget(a.id, 'profile'));
	if (approved) ensure(approved.length <= limit, 'Selection exceeds run or daily limit.');
	const requests = approved ?? proposals.filter((p) => !p.blocked).slice(0, Math.max(0, limit));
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
		const busy = db.queryFirst(
			"SELECT 1 FROM chix_history WHERE instance=? AND item=? AND kind='replacement' AND status IN ('submitted','pending','uncertain')",
			a.id,
			t.id
		);
		if (busy) {
			outcome.push('Replacement pending');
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
		ensure(budget(a.id, 'profile') < s.perDay, 'Daily limit reached.');
		const reason = manual ? 'Manual override' : p.reason;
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
			if (adaptive.enabled) adaptiveApplied(a.id, t.external, req.target);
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
