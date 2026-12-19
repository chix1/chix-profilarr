import { RadarrClient } from '$arr/clients/radarr.ts';
import { SonarrClient } from '$arr/clients/sonarr.ts';
import { arrClientOptionsFromInstance } from '$arr/factory.ts';
import { resolveRadarrInitialReleaseDate } from '$arr/releaseDates.ts';
import type { ArrInstance } from '$db/queries/arrInstances.ts';
import type {
	ArrQualityProfile,
	RadarrMovieFile,
	RadarrMovie,
	SonarrSeries,
	SonarrEpisode,
	SonarrEpisodeFile
} from '$arr/types.ts';
import type { Settings } from '$shared/chix/settings.ts';
import type { Facts } from '$shared/chix/rules.ts';
import { cache, cached, day, ensure } from './store.ts';
import { fromArr } from './metadata.ts';
import type { Metadata } from '$shared/chix/classification.ts';

export const GB = 1e9;
export type Profile = ArrQualityProfile & { minUpgradeFormatScore?: number };
export type FileInfo = (RadarrMovieFile | SonarrEpisodeFile) & {
	path?: string;
	edition?: string;
	sceneName?: string;
};
export type Media = {
	identity: string;
	item: number;
	title: string;
	kind: 'movie' | 'series';
	external: string;
	imdb?: string;
	file: number;
	path: string;
	size: number;
	edition: string;
	episodes: SonarrEpisode[];
	quality?: number;
	score?: number;
	codec?: string;
	resolution?: number;
	scene?: string;
	date?: string;
	runtime?: number;
};
export type Title = {
	/** Classification metadata read from Arr. */
	meta?: Metadata;
	/** Classification metadata from TMDb, filled by the metadata refresh. */
	tmdb?: Partial<Metadata>;
	id: number;
	title: string;
	current: number;
	facts: Facts;
	files: Media[];
	episodes: SonarrEpisode[];
	external: string;
	source: Record<string, string>;
	warnings: string[];
};
export type Library = { items: Title[]; profiles: Profile[]; time: number };
export type Arr = RadarrClient | SonarrClient;
export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export function connect(a: ArrInstance) {
	ensure(a.enabled && ['radarr', 'sonarr'].includes(a.type), 'Instance disabled or unsupported.');
	const Client = a.type === 'radarr' ? RadarrClient : SonarrClient;
	return new Client(
		a.url,
		a.api_key,
		arrClientOptionsFromInstance(a, { retries: 0, timeout: 90000 })
	);
}
export function score(file: FileInfo, profile?: Profile) {
	if (!profile || !Array.isArray(file.customFormats) || !Array.isArray(profile.formatItems))
		return file.customFormatScore;
	let total = 0;
	for (const f of file.customFormats) {
		const value = profile.formatItems.find((x) => x.format === f.id)?.score;
		if (typeof value !== 'number') return file.customFormatScore;
		total += value;
	}
	return total;
}
export function normalize(
	a: Pick<ArrInstance, 'name' | 'type'>,
	row: RadarrMovie | SonarrSeries,
	profile: Profile | undefined,
	tags: Map<number, string>,
	files: FileInfo[],
	episodes: SonarrEpisode[] = [],
	freeGB?: number
): Title {
	const movie = a.type === 'radarr';
	const m = movie ? (row as RadarrMovie) : undefined;
	const tv = !movie ? (row as SonarrSeries & { nextAiring?: string }) : undefined;
	const external = movie
		? m?.tmdbId
			? 'tmdb:' + m.tmdbId
			: m?.imdbId
		: tv?.tvdbId
			? 'tvdb:' + tv.tvdbId
			: tv?.imdbId;
	const warnings: string[] = [];
	const released = m ? resolveRadarrInitialReleaseDate(m) : tv?.firstAired;
	const byFile = new Map<number, SonarrEpisode[]>();
	for (const e of episodes) {
		const group = byFile.get(e.episodeFileId) ?? [];
		group.push(e);
		byFile.set(e.episodeFileId, group);
	}
	const fileIds = new Set(files.map((f) => f.id));
	const media = files.map((f) => {
		const eps = (byFile.get(f.id) ?? []).sort(
			(a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
		);
		const suffix = movie ? '' : eps.map((e) => `S${e.seasonNumber}E${e.episodeNumber}`).join('+');
		const identity = `${row.id}:${external}:${suffix}`;
		const path = f.path || (row.path && f.relativePath ? row.path + '/' + f.relativePath : '');
		return {
			identity,
			item: row.id,
			title: row.title,
			kind: movie ? ('movie' as const) : ('series' as const),
			external: external ?? '',
			imdb: row.imdbId,
			file: f.id,
			path,
			size: f.size!,
			edition: f.edition?.trim() ?? '',
			episodes: eps,
			quality: f.quality?.quality?.id,
			score: score(f, profile),
			codec: f.mediaInfo?.videoCodec,
			resolution: f.quality?.quality?.resolution,
			scene: f.sceneName,
			date: f.dateAdded,
			runtime: row.runtime
		};
	});
	const hasFile =
		m?.hasFile ??
		(tv?.statistics?.episodeFileCount != null ? tv.statistics.episodeFileCount > 0 : undefined);
	const count = tv?.statistics?.episodeFileCount;
	if (
		(hasFile && !files.length) ||
		(count != null && count !== files.length) ||
		episodes.some((e) => e.hasFile && !fileIds.has(e.episodeFileId))
	)
		warnings.push('Incomplete file inventory');
	if (!external || media.some((f) => !f.path || !f.size || (!movie && !f.episodes.length)))
		warnings.push('Incomplete media identity');
	const collect = (fn: (f: FileInfo) => string | number | undefined) => {
		const values = files.map(fn);
		return values.length && values.every((x) => x !== undefined && x !== null && x !== '')
			? [...new Set(values.map(String))]
			: undefined;
	};
	const complete = media.length && media.every((f) => f.size > 0);
	const bytes = complete
		? media.reduce((n, f) => n + f.size, 0)
		: (m?.sizeOnDisk ?? tv?.statistics?.sizeOnDisk);
	const n = movie ? 1 : episodes.filter((e) => e.hasFile).length;
	const rating = m?.ratings;
	const facts: Facts = {
		title: row.title,
		originalTitle: m?.originalTitle,
		year: row.year,
		instance: a.name,
		profile: profile?.name,
		status: row.status,
		root: row.rootFolderPath,
		genres: row.genres,
		tags: row.tags?.every((id) => tags.has(id)) ? row.tags.map((id) => tags.get(id)!) : undefined,
		runtime: row.runtime,
		studio: m?.studio,
		language: row.originalLanguage?.name,
		certification: row.certification,
		keywords: m?.keywords,
		edition: media[0]?.edition || undefined,
		collection: m?.collection?.title ?? m?.collection?.name,
		added: row.added,
		monitored: row.monitored,
		hasFile,
		freeGB,
		released,
		ageDays:
			released && Number.isFinite(Date.parse(released))
				? Math.floor((Date.now() - Date.parse(released)) / day)
				: undefined,
		network: tv?.network,
		seriesType: tv?.seriesType,
		firstAired: tv?.firstAired,
		lastAired: tv?.lastAired ?? tv?.previousAiring,
		nextAiring: tv?.nextAiring,
		seasonCount: tv?.statistics?.seasonCount,
		episodeCount: tv?.statistics?.episodeCount,
		imdbId: row.imdbId,
		imdbRating: rating?.imdb?.value,
		imdbVotes: rating?.imdb?.votes,
		tmdbRating: rating?.tmdb?.value,
		tmdbVotes: rating?.tmdb?.votes,
		popularity: m?.popularity,
		rating: tv?.ratings?.value,
		votes: tv?.ratings?.votes,
		metacritic: rating?.metacritic?.value,
		rottenTomatoes: rating?.rottenTomatoes?.value,
		trakt: rating?.trakt?.value,
		sizeGB: bytes != null ? bytes / GB : undefined,
		averageEpisodeGB: !movie && n && complete ? bytes! / GB / n : undefined,
		largestEpisodeGB:
			!movie && complete
				? Math.max(...media.map((f) => f.size / f.episodes.length)) / GB
				: undefined,
		mbPerMinute: bytes != null && row.runtime && n ? bytes / 1e6 / row.runtime / n : undefined,
		quality: collect((f) => f.quality?.quality?.name),
		resolution: collect((f) => f.quality?.quality?.resolution),
		videoCodec: collect((f) => f.mediaInfo?.videoCodec),
		audioCodec: collect((f) => f.mediaInfo?.audioCodec),
		hdr: collect((f) => f.mediaInfo?.videoDynamicRangeType || f.mediaInfo?.videoDynamicRange),
		releaseGroup: collect((f) => f.releaseGroup),
		formats:
			files.length && files.every((f) => Array.isArray(f.customFormats))
				? [...new Set(files.flatMap((f) => f.customFormats.map((c) => c.name)))]
				: undefined,
		videoMbps:
			files.length && files.every((f) => f.mediaInfo?.videoBitrate != null)
				? files.reduce((n, f) => n + f.mediaInfo!.videoBitrate!, 0) / files.length / 1e6
				: undefined,
		score:
			media.length && media.every((f) => Number.isFinite(f.score))
				? media.reduce((n, f) => n + f.score!, 0) / media.length
				: undefined,
		imported: media
			.map((f) => f.date)
			.filter(Boolean)
			.sort()
			.at(-1)
	};
	return {
		meta: fromArr(movie ? 'movie' : 'tv', row, episodes),
		id: row.id,
		title: row.title,
		current: row.qualityProfileId,
		external: external ?? '',
		facts,
		files: media,
		episodes,
		source: { default: a.type },
		warnings
	};
}

export async function library(
	a: ArrInstance,
	c: Arr,
	s: Settings,
	fresh = false,
	only?: number
): Promise<Library> {
	const hit = !fresh && !only && cached<Library>(a.id, 'library', s.refresh);
	if (hit) return hit;
	const [profiles, tags, roots] = await Promise.all([
		c.getQualityProfiles(),
		c.getTags(),
		c.get<{ path: string; freeSpace: number }[]>('/api/v3/rootfolder').catch(() => [])
	]);
	const labels = new Map(tags.map((t) => [t.id, t.label]));
	const items: Title[] = [];
	const add = (m: RadarrMovie | SonarrSeries, f: FileInfo[], eps?: SonarrEpisode[]) => {
		const space = roots.find((r) => r.path === m.rootFolderPath)?.freeSpace;
		items.push(
			normalize(
				a,
				m,
				profiles.find((p) => p.id === m.qualityProfileId),
				labels,
				f,
				eps,
				space == null ? undefined : space / GB
			)
		);
	};
	if (c instanceof RadarrClient) {
		const rows = only ? [await c.get<RadarrMovie>(`/api/v3/movie/${only}`)] : await c.getMovies();
		const files = await c.getMovieFiles(rows.filter((m) => m.hasFile).map((m) => m.id));
		const byId = new Map(files.map((f) => [f.movieId, f]));
		for (const m of rows) add(m, byId.has(m.id) ? [byId.get(m.id)!] : []);
	} else {
		const rows = only ? [await c.getSeries(only)] : await c.getAllSeries();
		for (const series of rows) {
			const [files, episodes] = await Promise.all([
				c.getEpisodeFiles(series.id),
				c.getEpisodes(series.id)
			]);
			add(series, files, episodes);
			if (!only) await delay(100);
		}
	}
	const result = { items, profiles, time: Date.now() };
	if (!only) cache(a.id, 'library', result);
	return result;
}
