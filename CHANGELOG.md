# Chix-Profilarr changelog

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
