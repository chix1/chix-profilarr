// Replaces a series season by season, preferring one release group for all of them.
import type { SonarrClient } from '$arr/clients/sonarr.ts';
import type { SonarrEpisodeFile, SonarrRelease, SonarrSeries } from '$arr/types.ts';
import { pickSeasonPacks, type KeptSeason, type SeasonChoice } from '$shared/chix/seasons.ts';
import type { controller } from './control.ts';

type Control = NonNullable<ReturnType<typeof controller>>;

/** The group most of a season's files come from. */
export function mainGroup(files: SonarrEpisodeFile[]) {
	const count = new Map<string, number>();
	for (const f of files)
		if (f.releaseGroup) count.set(f.releaseGroup, (count.get(f.releaseGroup) ?? 0) + 1);
	return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export async function replaceSeasons(
	c: SonarrClient,
	series: SonarrSeries,
	files: SonarrEpisodeFile[],
	control: Control
) {
	const kept: KeptSeason[] = [];
	const wanted: (Omit<SeasonChoice<SonarrRelease>, 'releases'> & { gb: number })[] = [];
	for (const s of series.seasons) {
		const own = files.filter((f) => f.seasonNumber === s.seasonNumber);
		// Specials never come as packs, and a season that is still airing has none yet.
		if (!s.seasonNumber || !own.length || s.statistics?.nextAiring) continue;
		const bytes = own.reduce((n, f) => n + f.size, 0);
		const choice = control.season(series.id, s.seasonNumber, {
			profile: series.qualityProfileId,
			bytes,
			hours: ((series.runtime ?? 0) * own.length) / 60,
			resolution: Math.min(...own.map((f) => f.quality.quality.resolution ?? 0)),
			// Arr refuses a pack at import when any of its episodes scores lower.
			score: Math.max(...own.map((f) => f.customFormatScore ?? 0))
		});
		if (choice) wanted.push({ ...choice, season: s.seasonNumber, gb: bytes / 1e9 });
		else kept.push({ season: s.seasonNumber, group: mainGroup(own) });
	}
	const errors: string[] = [];
	const searched: SeasonChoice<SonarrRelease>[] = [];
	const blocked = wanted.length ? await c.getBlockedTitles(series.id) : new Set<string>();
	for (const w of wanted) {
		try {
			const releases = await c.getSeasonPackReleases(series.id, w.season);
			searched.push({
				...w,
				blocked,
				releases: releases.filter(
					(r) => r.mappedSeriesId === series.id && r.mappedSeasonNumber === w.season
				)
			});
		} catch (e) {
			// One bad release from an indexer can break Sonarr's search for a whole season.
			errors.push(
				`${series.title} S${w.season}: ${e instanceof Error ? e.message : 'search failed'}`
			);
			const own = files.filter((f) => f.seasonNumber === w.season);
			kept.push({ season: w.season, group: mainGroup(own) });
		}
	}
	const picks = pickSeasonPacks(searched, kept, control.groupScorePercent);
	const saved = searched.reduce((n, w) => {
		const pick = picks.get(w.season);
		return pick ? n + wanted.find((x) => x.season === w.season)!.gb - pick.size / 1e9 : n;
	}, 0);
	const mayGrow = searched.some((w) => picks.has(w.season) && !Number.isFinite(w.limit));
	const grabbed: SonarrRelease[] = [];
	if (picks.size && (mayGrow || saved >= control.saveGB))
		for (const [season, release] of [...picks].sort((a, b) => a[0] - b[0])) {
			try {
				await c.grabRelease(release);
				control.seasonGrabbed(series.id, season);
				grabbed.push(release);
			} catch (e) {
				errors.push(
					`${series.title} S${season}: ${e instanceof Error ? e.message : 'download failed'}`
				);
			}
		}
	if (grabbed.length) control.seriesGrabbed(series, grabbed);
	return { grabbed, searches: wanted.length, errors };
}

/**
 * Downloads the missing seasons of a series, preferring one release group for all of them.
 * Only releases Sonarr accepts are used. Whatever a pack cannot fill is left to Sonarr.
 */
export async function fillSeasons(
	c: SonarrClient,
	series: SonarrSeries,
	groupScorePercent: number
): Promise<{ grabbed: { season: number; release: SonarrRelease }[]; errors: string[] }> {
	const lacking = series.seasons.filter(
		(s) =>
			s.seasonNumber > 0 &&
			s.monitored &&
			!!s.statistics &&
			s.statistics.episodeFileCount < s.statistics.episodeCount
	);
	// A season with some files, or still airing, is filled episode by episode.
	const whole = lacking.filter((s) => !s.statistics!.episodeFileCount && !s.statistics!.nextAiring);
	const rest = new Set(lacking.filter((s) => !whole.includes(s)).map((s) => s.seasonNumber));
	const errors: string[] = [];
	const fail = (season: number, e: unknown) =>
		errors.push(`${series.title} S${season}: ${e instanceof Error ? e.message : 'search failed'}`);
	const searched: SeasonChoice<SonarrRelease>[] = [];
	for (const { seasonNumber: season } of whole) {
		try {
			const own = (await c.getReleases(series.id, season)).filter(
				(r) => r.mappedSeriesId === series.id && r.mappedSeasonNumber === season
			);
			// Without a size limit here, only what Sonarr itself approves is acceptable.
			searched.push({
				season,
				releases: own.filter((r) => r.fullSeason),
				limit: Infinity,
				max: Infinity,
				score: 0,
				resolution: 1,
				minSeeders: 1
			});
			if (own.some((r) => !r.fullSeason && r.approved && !r.rejected)) rest.add(season);
		} catch (e) {
			fail(season, e);
			rest.add(season);
		}
	}
	const kept: KeptSeason[] = [];
	if (searched.length && series.statistics?.episodeFileCount) {
		const files = await c.getEpisodeFiles(series.id);
		for (const s of series.seasons) {
			const group = mainGroup(files.filter((f) => f.seasonNumber === s.seasonNumber));
			if (group) kept.push({ season: s.seasonNumber, group });
		}
	}
	const grabbed: { season: number; release: SonarrRelease }[] = [];
	const picks = pickSeasonPacks(searched, kept, groupScorePercent);
	for (const [season, release] of [...picks].sort((a, b) => a[0] - b[0])) {
		try {
			await c.grabRelease(release);
			grabbed.push({ season, release });
			rest.delete(season);
		} catch (e) {
			fail(season, e);
			rest.add(season);
		}
	}
	for (const season of [...rest].sort((a, b) => a - b)) await c.searchSeason(series.id, season);
	return { grabbed, errors };
}
