# Chix-Profilarr changelog

## Saved space in Upgrades · 2026-12-22

- Run history shows how much space every replacement saved, per run, movie and season, and in
  total. Sizes come from Arr's history, so earlier runs are included and only imported files count.

## Controlled replacements · 2026-12-22

- **Only Upgrades may replace files that already exist**: movies and episodes with a file stop
  being monitored, so RSS and Arr's own searches leave them alone. Upgrades opens one series at
  a time while it is searched and closes it afterwards.
- Upgrades picks the movie release itself: it must save at least the set percentage and size,
  unless the movie moves up to a 4K tier. A movie is replaced at most twice by default.
- New titles get their profile within minutes, outside the daily limit, and are then searched
  for once, up to a daily limit.
- Profile decisions can be locked. Each is reviewed once, a year after the premiere.
- Everything is off by default.
- Upgrades never picks a movie release above its tier's Max GB/h or the movie size limit.
- Saved settings are evaluated at the next check instead of after the previous interval.

## Baseline 2 and cleanup · 2026-12-20

- Tiers default to community Quality Profiles: Dumpstarr `Movies 2160p` and `TV 2160p`,
  Dictionarry `2160p Efficient`, `1080p Efficient` and `1080p Compact`. Identified by database
  repository and exact name, stored as stable IDs, overridable, with `Missing database` and
  `Missing quality profile` states. Profile contents stay owned by the databases.
- Removed twelve TMDB keywords that never resolved, including from existing installations
  unless edited or verified.
- **Removed Subtitle Protection** completely: backups, restores, catalog, watcher, import
  events endpoint and API permission, Bazarr adapter, upgrade gate, settings, ffmpeg and the
  `/subtitle-backup` volume. Its database tables are dropped; files on disk are not touched.
- **Removed Storage replacement**: release inspection, approved and automatic replacements,
  their settings and quotas. Storage Overview is read only and now shows the Dynamic Profiles
  estimate. Chix no longer needs a media mount.
- Sizes are shown in decimal units with up to two decimals, such as 31.81 TB, everywhere,
  with exact bytes on hover.
- The Chix attribution follows the theme and sits above the Profilarr information box.

## Adaptive Quality v1 in Dynamic Profiles · 2026-12-19

- The Chix – Adaptive Quality v1 baseline is now a set of ordinary, editable Dynamic Profiles
  rules (M02–M15, T02–T13) instead of a separate page and JSON editor.
- Added classification fields to the rule builder: Visual Class, Audience Class, Relevance,
  Storage Class, rating source, total runtime, estimated Cinematic size, Cinematic budget and
  verified visual awards.
- Rules can target logical tiers mapped to Quality Profile IDs per instance.
- Added editors for tiers, genres, keywords, audience thresholds, regional adjustments,
  awards, relevance windows, budgets, confirmation periods, hysteresis and caches.
- Added use, duplicate, reset, export and import of the baseline.
- Preview shows classification, estimated storage, upgrade and downgrade counts, confirmation
  state and a per-title explanation, with Visual Class overrides and profile locks.
- One TMDB loader now serves both rule metadata and classification. Settings saves keep TMDB
  metadata. Earlier adaptive mappings, overrides, locks and keyword IDs are migrated.
- Automation stays off by default. See [the baseline guide](docs/chix/ADAPTIVE.md).

## Unreleased · 2026-12-18

- Based on Profilarr v2.3.1, commit `0583ee157985e8d69cb05f6047a3c4dda9f03b33`.
  Retained history, AGPL-3.0, PCD support, authentication and parser.
- Added the Arr Automation tab with nested Dynamic Profiles, preview, locks,
  manual rollback, optional metadata, scheduling and persistent Activity.
- Added checksum-based subtitle backups, incremental scans, import notifications,
  safe restoration, Swedish and English policies and optional Bazarr requests.
- Added candidate-specific storage checks, per-instance budgets and measured
  savings reporting. Integrated the backup gate with existing live Upgrades.
- Default Compose and Unraid deployments run only the Chix app. Enable
  the parser separately with `compose.chix.parser.yml` for upstream testing.
  Source builds use `compose.dev.yml`. Both standalone and optional modes
  are checked in CI.
- Added independent CI and versioned release gates.
  Manual development builds require a live Radarr, Sonarr and Bazarr test
  before publishing the two `:dev` packages. Stable tags are independent.

See [operator notes](docs/chix/OPERATIONS.md) for limitations and
[upstream releases](https://github.com/Dictionarry-Hub/profilarr/releases)
for earlier history.
