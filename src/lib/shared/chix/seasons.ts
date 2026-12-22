import { acceptable, type Candidate, type Choice } from './control.ts';

export type Pack = Candidate & {
	title: string;
	releaseGroup?: string | null;
	seeders?: number | null;
};
export type SeasonChoice<T extends Pack> = Choice & { season: number; releases: T[] };
/** A season that keeps its files, and the group they come from. */
export type KeptSeason = { season: number; group?: string | null };

/** The title without season and year, so packs from one series run share the same text. */
export const version = (title: string) =>
	title
		.toLowerCase()
		.replace(/\.(mkv|mp4)$/, '')
		.replace(/\bseason[ ._-]*\d+|\bs\d{1,2}\b/g, ' ')
		.replace(/\b(19|20)\d{2}\b/g, ' ')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

const groupOf = (r: Pack) => r.releaseGroup?.trim().toLowerCase() || 'unknown ' + version(r.title);
const score = (r: Pack) => r.customFormatScore ?? 0;

/**
 * Chooses season packs so that a series ends up with as few release groups as possible.
 * Only releases the profile accepts take part, and none that scores more than
 * `scorePercent` below the best one for its season, so quality is never given up for a match.
 */
export function pickSeasonPacks<T extends Pack>(
	seasons: SeasonChoice<T>[],
	kept: KeptSeason[],
	scorePercent: number
): Map<number, T> {
	const open = new Map<number, T[]>();
	for (const s of seasons) {
		const list = acceptable(s.releases, s);
		if (!list.length) continue;
		const best = Math.max(...list.map(score));
		const least = best - (Math.abs(best) * scorePercent) / 100;
		open.set(
			s.season,
			list.filter((r) => score(r) >= least)
		);
	}
	const has = new Map<string, number>();
	for (const k of kept) {
		const g = k.group?.trim().toLowerCase();
		if (g) has.set(g, (has.get(g) ?? 0) + 1);
	}
	const chosen = new Map<number, T>();
	while (open.size) {
		const groups = new Map<string, Map<number, T[]>>();
		for (const [season, list] of open)
			for (const r of list) {
				const g = groupOf(r);
				if (!groups.has(g)) groups.set(g, new Map());
				const own = groups.get(g)!;
				own.set(season, [...(own.get(season) ?? []), r]);
			}
		const ranked = [...groups]
			.map(([name, own]) => {
				const top = [...own.values()].map((l) => Math.max(...l.map(score)));
				const size = [...own.values()].map((l) => Math.min(...l.map((r) => r.size)));
				const mean = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;
				return { own, count: own.size + (has.get(name) ?? 0), score: mean(top), size: mean(size) };
			})
			.sort((a, b) => b.count - a.count || b.score - a.score || a.size - b.size);
		const { own } = ranked[0];
		// One group can have several encodes of a series. Prefer the one with most seasons.
		const versions = new Map<string, Set<number>>();
		for (const [season, list] of own)
			for (const r of list) {
				const v = version(r.title);
				versions.set(v, (versions.get(v) ?? new Set()).add(season));
			}
		const spread = (r: T) => versions.get(version(r.title))!.size;
		for (const [season, list] of own) {
			chosen.set(
				season,
				list.sort(
					(a, b) =>
						spread(b) - spread(a) ||
						score(b) - score(a) ||
						(b.seeders ?? 0) - (a.seeders ?? 0) ||
						a.size - b.size
				)[0]
			);
			open.delete(season);
		}
	}
	return chosen;
}
