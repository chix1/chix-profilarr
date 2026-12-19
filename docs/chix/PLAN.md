# Chix-Profilarr implementation plan

> Historical. Subtitle Protection and the Storage replacement searches described
> below were removed on 2026-12-20. Chix now only assigns Quality Profiles and
> reports storage; Arr performs every search and download.

Reviewed before implementation on 2026-12-18. This is an unofficial modification of
[Profilarr v2.3.1](https://github.com/Dictionarry-Hub/profilarr/releases/tag/v2.3.1),
commit 0583ee157985e8d69cb05f6047a3c4dda9f03b33. Keep the upstream AGPL-3.0
license and history. Use the same parser tag as this baseline. The default upstream
branch is develop, which contains changes awaiting stable release.

## What already exists

- [Architecture](../ARCHITECTURE.md), [development](../DEVELOPMENT.md) and
  [contributing](../CONTRIBUTING.md) describe Deno 2.9.8, SvelteKit, Svelte 5,
  Tailwind 4, Node 22, SQLite WAL, .NET 8 and Deno unit tests. Docker compiles
  server.js and a Deno executable. The entrypoint handles secrets, ownership,
  umask and signals. Keep it.
- src/hooks.server.ts initializes config, pending restore, migrations, auth,
  PCD caches and the dispatcher. Use the authenticated Arr layout and session
  routes. Do not change login, PCD schemas, profile sync or score authoring.
  Store fork state in additional SQLite tables. Upstream migrations end at 076.
- src/lib/server/utils/arr/clients supports batched Radarr files, Sonarr
  episodes and files, tags, profiles and interactive releases. Library projections
  normalize absent scores to zero and flatten identities. Use typed raw responses
  for decisions. Reuse the release date resolver and the existing clients.
- src/lib/shared/upgrades/filters.ts, server/upgrades/processor.ts, preview.ts,
  sonarrScores.ts and cooldown.ts provide filters, selectors, dry runs and search
  handling. Existing live searches invoke MoviesSearch or SeriesSearch. They
  cannot enforce a per-release byte budget. Add an explicit candidate path,
  preserve normal searches and gate both with a verified subtitle snapshot.
  Missing-aware rules need three-valued logic even under negation.
- src/lib/server/jobs registers handlers, deduplicates scheduled work, recovers
  interrupted jobs and broadcasts progress. Integrate there. Use existing
  logger and activity events. Add durable intent records before external writes.
- Related open issues reviewed include [profile automation](https://github.com/Dictionarry-Hub/profilarr/issues/369),
  [filter backoff](https://github.com/Dictionarry-Hub/profilarr/issues/398) and
  [episode views](https://github.com/Dictionarry-Hub/profilarr/issues/582).
  Revisit this boundary before merging future releases.

## API findings

The [Radarr editor](https://github.com/Radarr/Radarr/blob/master/src/Radarr.Api.V3/Movies/MovieEditorController.cs)
and [Sonarr editor](https://github.com/Sonarr/Sonarr/blob/main/src/Sonarr.Api.V3/Series/SeriesEditorController.cs)
accept a profile ID for movies and whole series. Sonarr seasons and episodes are
search scopes only. Both release controllers look up cached interactive results
by indexer ID and GUID. A manual grab can bypass normal rejection decisions,
so require explicit approval, check the exact release again and reject uncertainty.
[Bazarr's API](https://github.com/morpheus65535/bazarr/tree/master/bazarr/api)
uses an X-API-KEY header, scoped disk scans and indexed external paths for sync.
No pre-deletion event is assumed. Do not infer subtitle origin from language.

## Sequence and verification gates

1. Preserve the baseline, pin parser and runtime, expose corresponding source,
   build on Linux and smoke-test before any separately authorized publication.
   The unmodified Windows suite passed 901 tests. Six upstream backup/path
   tests failed on this host. Compare against Linux CI.
2. Add typed metadata, rules, explanations, locks, exclusions, assignment history,
   scheduler and manual review. Exercise mocked writes, repeat runs and unknowns.
3. Add external content-addressed subtitle storage, stable associations, settled
   import reconciliation and optional Bazarr. Test in disposable directories
   with renamed and conflicting files, restarts and service failures.
4. Gate searches. Test quality groups, scores, rejections, pack scope, runtime
   targets and budgets. Never remove a file, fake a missing item or retry a grab
   whose outcome is unknown.
5. Add aggregate statistics and per-instance controls within the Arr UI. Test
   migrations over upstream data, larger synthetic libraries, type checks,
   production container startup and upgrade instructions.

All new scheduled work starts disabled. Only opt in after reviewing a preview,
mounts, limits and a successful backup on disposable data. Keep optional
providers independent and disclose any unsupported API behavior.
