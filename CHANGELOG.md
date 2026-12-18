# Chix-Profilarr changelog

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
