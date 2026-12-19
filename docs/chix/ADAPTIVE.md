# Chix – Adaptive Quality v1

Open **Arr → instance → Automation → Chix – Adaptive Quality v1**.

This baseline assigns existing Quality Profiles. It does not create profiles, change Custom Format scores, search releases, download or delete media. No Plex, viewing history, AI classification or synopsis analysis is used. Automatic replacement jobs are suppressed while this baseline is enabled. Existing manual storage tools remain separate.

## First use

1. Preview the library. Evaluation works with unmapped logical profiles and with automation disabled.
2. Select **Use baseline**, map logical tiers to existing profiles, and save. Mappings use IDs, not names. Missing or deleted mappings block application.
3. Configure your TMDb API token in the existing Automation settings. A v3 API key or a v4 read token is supported for adaptive metadata.
4. Run **Verify next keyword batch and genre IDs** until the catalog has been processed. Exact unique keyword name matches are resolved through TMDb, then classification uses their verified IDs only. Unresolved keywords remain inactive. Repeated batches resume from persistent resolutions and daily unresolved-result caches.
5. Preview again. Use **Refresh and re-evaluate next batch** to force a bounded metadata refresh. Scheduled evaluation is daily, with incremental pending batches continuing every minute. A selected title can be refreshed separately.
6. Review explanations, budgets and pending changes. To apply manually, use the existing Automation preview and **Apply selected**. Automatic application requires both the baseline checkbox and the existing instance automation switch. Both remain disabled on installation. Existing instance run/day limits, exclusions, pause, subtitle protection and profile-write checks still apply.

The baseline replaces legacy rule selection only when enabled. Enabling it does not bypass confirmation periods for an existing library. Unknown current tiers use the conservative downgrade delay. New titles added after activation, with no files and adequate metadata, may receive an immediate initial assignment.

## Editable configuration

Mappings and budgets have dedicated controls. **Edit rules and all baseline settings** exposes validated, versioned JSON for genre mappings, keyword groups and relevant genre combinations, audience thresholds, regional adjustments, relevance windows, runtime limits, storage budgets, rule ordering, confirmation delays, hysteresis, cache lifetimes and awards. Click **Load edited configuration**, preview, then save.

**Duplicate baseline** archives the previous configuration locally and activates an independently editable copy with automatic application disabled. Export/import supports copying configurations between instances, but profile IDs must be remapped for the destination. Import disables evaluation and application. Reset restores the shipped rules while preserving mappings, visual overrides and locks. Updates never overwrite a stored configuration automatically.

Open a title to set an independent Visual Class override or a mapped Quality Profile lock. Save before applying a locked profile. The lock persists across restarts and resets. A profile changed directly in Arr after evaluation blocks automatic changes for manual review. Manual locks override classification, including runtime limits, but never silently submit a download.

## Classification and profile selection

The pure engine in `src/lib/shared/chix/adaptive.ts` is separate from the seed rules in `adaptive-default.json`. Genre order and duplicates do not affect classification. Visual keywords require a relevant genre. Two visual candidate genres produce High. One produces Medium. Medium keywords precede Strong Low formats, which precede ordinary Medium genres. Unknown-only metadata is Unknown. Unknown genres alongside Low or neutral signals are Medium and flagged for review.

IMDb is used only when its rating and positive vote count are valid together on a ten-point scale. Otherwise the engine uses TMDb as a complete pair. Generic Sonarr ratings are not interpreted as IMDb. Swedish language or Swedish origin applies one 0.20 multiplier to vote requirements, including alternatives. Multiple regional matches use the smallest multiplier once. Missing ratings remain Unknown, while NEW visual films may still qualify under M05/M07.

The seven tiers use decimal GB per hour:

| Tier              | Resolution | Minimum | Target | Maximum |
| ----------------- | ---------: | ------: | -----: | ------: |
| Movie – Cinematic |      2160p |       4 |      6 |       8 |
| Movie – Premium   |      2160p |       2 |      3 |       4 |
| Movie – Standard  |      1080p |     1.3 |    1.8 |     2.5 |
| Movie – Compact   |      1080p |     0.8 |    1.2 |     1.5 |
| TV – Cinematic    |      2160p |       2 |      3 |       4 |
| TV – Standard     |      1080p |     0.9 |    1.3 |     1.8 |
| TV – Compact      |      1080p |     0.5 |    0.8 |       1 |

These are estimates and decision budgets, not Arr size limits or promises of available releases. Movie targets are capped at 20 GB. TV Cinematic requires known runtime at most 60 hours and estimated target at most 180 GB. Ordinary known future episodes are included. Season zero is excluded. Missing episode runtime uses the season median, series median, then a reliable metadata average. Missing inventory or runtime prevents Cinematic.

Movie relevance prefers first digital release, physical release, then original release. Digital/physical dates more than 365 days after the original premiere fall back to the original date. NEW ends exactly at 365 days. TV relevance uses ordinary episode dates and status, never status alone. Future releases are UPCOMING, not negative-age NEW titles.

## Stability and persistence

The existing Chix SQLite state/cache tables store configuration revisions, metadata, keyword resolutions, incremental cursors, backoff deadlines, confirmation state and manual exceptions. There is no second scheduler or separate profile-write implementation. Evaluations use the existing exclusive instance lock and job queue.

Upgrade/downgrade confirmation defaults to 7/30 days. Changing the recommendation or configuration revision restarts confirmation. Metadata errors pause progress and preserve the previous valid audience state. Hysteresis retains only a previously satisfied condition from the same rating source, using 0.2 rating points and 10% votes. It cannot extend release windows or override budgets. Snapshots survive restarts.

## Metadata coverage

| Field                     | Arr                                                                      | TMDb fallback                                                  |
| ------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Identity                  | Movie TMDb/IMDb, series TVDb/IMDb                                        | `/find` with exact external ID and unique match                |
| Genres                    | Exact English names mapped to standard IDs, unknown names remain unknown | Movie/TV details, genre list verification                      |
| Keywords                  | Names are not used as verified IDs                                       | `/movie/{id}/keywords`, `/tv/{id}/keywords`                    |
| IMDb rating/votes         | Explicit IMDb pair only                                                  | Not supplied by TMDb                                           |
| TMDb rating/votes         | Explicit TMDb pair                                                       | Details vote average/count                                     |
| Original language         | Swedish or two-letter language metadata                                  | `original_language`                                            |
| Origin country            | Not assumed from studio/network                                          | `origin_country`, production country ISO codes                 |
| Film release dates        | In-cinemas, digital, physical                                            | Details and `/release_dates`, types 4/5                        |
| TV dates/status           | First air, status, ordinary episode dates                                | Details and ordinary season episode dates                      |
| Runtime/episode inventory | Episode runtime, title runtime, all known episodes                       | Season endpoints, metadata average, medians                    |
| Current profile/size      | Profile ID and actual file inventory from Arr                            | Never inferred from TMDb                                       |
| Awards                    | No automatic source assumed                                              | Manually maintained verified winner list with source reference |

The initial keyword catalog intentionally ships with **no fabricated IDs**. All entries are unresolved until your TMDb credential verifies them. No live keyword verification was possible without a configured user token during development. Genre IDs are seeded from the requested standard mapping and checked against the live official lists by the verification action. Awards start empty. Only the documented Academy/BAFTA visual categories and Emmy visual categories affect Visual Class, and only the documented top-title categories affect Audience Class. `verified: true` denotes an independently checked win, not a nomination.

Requests are sequential, bounded per batch, cached separately for details/keywords/releases/seasons and resumed after interruption. HTTP 429 persists Retry-After backoff without blocking the worker. Other transient server failures retry with exponential delay. Keys are never included in configuration exports, UI responses or request logs. Established movie detail cache defaults to seven days, ended TV to thirty days, keywords to thirty days and established release dates to ninety days. Changed rules and time boundaries are evaluated locally without requiring a new external fetch.

## Validation and limitations

Deterministic tests cover the full genre example matrix, genre ordering/deduplication, source pairing, Swedish adjustments, alternatives, rating/vote hysteresis, release boundaries, rereleases, inactive continuing shows, runtime fallbacks, storage gates, missing metadata, confirmation persistence and profile locks. Integration fixtures exercise the existing Arr profile editor path and verify preview cannot write to Arr. The container browser smoke test covers the new editor and preview.

Preview estimates compare full known series runtime, including known future episodes, against current files. This is a target-library estimate, not guaranteed space recovered. Some titles lack sufficient metadata. Missing data, unresolved keywords and unknown current profile tiers are shown explicitly. A compact tier does not yet implement YTS fallback or smaller-file replacement selection, which are outside this baseline assignment task.

TMDb API references: [movie genres](https://developer.themoviedb.org/reference/genre-movie-list), [TV genres](https://developer.themoviedb.org/reference/genre-tv-list), [release types](https://developer.themoviedb.org/reference/movie-release-dates), [keyword search](https://developer.themoviedb.org/reference/search-keyword).
