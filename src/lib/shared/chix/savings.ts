import type { UpgradeJobLog } from '$lib/server/upgrades/types.ts';

export type HistoryEvent = {
	eventType: string;
	date: string;
	sourceTitle?: string;
	movieId?: number;
	seriesId?: number;
	episode?: { seasonNumber?: number };
	data?: Record<string, string | undefined>;
};
export type Size = { before: number; after: number; files: number };
export type Savings = { total: Size; items: Record<string, Size> };
export const savingKey = (run: string, item: number, season?: number | null) =>
	`${run}:${item}${season == null ? '' : ':' + season}`;

/** Data keys are camelCase in current Arr versions, and were not always. */
const field = (e: HistoryEvent, name: string) =>
	Object.entries(e.data ?? {}).find(([k]) => k.toLowerCase() === name)?.[1];

/**
 * Sizes of files that Upgrades replaced, from Arr's own history: what was deleted for an
 * upgrade and what was imported in its place. Downloads that never finished count as nothing.
 */
export function replacedSizes(runs: UpgradeJobLog[], events: HistoryEvent[]): Savings {
	const grabs = runs
		.filter((r) => !r.config.dryRun)
		.flatMap((r) =>
			r.selection.items
				.filter((i) => i.upgrades.length)
				.map((i) => ({ run: r.id, item: i.id, time: Date.parse(r.startedAt) }))
		)
		.sort((a, b) => b.time - a.time);
	const pairs = new Map<
		string,
		{ key: string[]; before: number; after: number; deleted: number; imported: number }
	>();
	const seen = new Set<string>();
	for (const e of events) {
		const item = e.movieId ?? e.seriesId;
		const time = Date.parse(e.date);
		const grab = grabs.find((g) => g.item === item && g.time <= time);
		const size = Number(field(e, 'size'));
		if (!grab || !Number.isFinite(size)) continue;
		const type = e.eventType.toLowerCase();
		const deleted =
			/^(movie|episode)filedeleted$/.test(type) && field(e, 'reason')?.toLowerCase() === 'upgrade';
		const imported = type === 'downloadfolderimported';
		if (!deleted && !imported) continue;
		// A file with several episodes has one event per episode.
		const file = `${deleted}:${grab.run}:${item}:${deleted ? e.sourceTitle : (field(e, 'fileid') ?? e.sourceTitle)}`;
		if (seen.has(file)) continue;
		seen.add(file);
		const season = e.episode?.seasonNumber;
		const id = savingKey(grab.run, grab.item, season);
		const p = pairs.get(id) ?? {
			key: season == null ? [id] : [id, savingKey(grab.run, grab.item)],
			before: 0,
			after: 0,
			deleted: 0,
			imported: 0
		};
		if (deleted) {
			p.before += size;
			p.deleted++;
		} else {
			p.after += size;
			p.imported++;
		}
		pairs.set(id, p);
	}
	const total: Size = { before: 0, after: 0, files: 0 };
	const items: Record<string, Size> = {};
	for (const p of pairs.values()) {
		// Without both sides nothing was replaced, such as a missing episode that was found.
		if (!p.deleted || !p.imported) continue;
		for (const s of [
			total,
			...p.key.map((k) => (items[k] ??= { before: 0, after: 0, files: 0 }))
		]) {
			s.before += p.before;
			s.after += p.after;
			s.files += p.deleted;
		}
	}
	return { total, items };
}
