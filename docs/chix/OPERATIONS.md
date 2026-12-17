# Operator guide

Start with [installation](UNRAID.md). Profiles come from normal Profilarr
databases and Arr sync. Open **Arr instance → Automation** to choose among
existing profiles. Chix adds no default profile or content rule.

## First run

1. Keep profile actions and schedules off. Add a rule, choose a profile, and
   preview the draft. Expand a title to see its source fields and any blockers.
2. Save the settings, refresh from Arr, and compare the selected titles to the
   actual instance. Unlock only the titles you intend to change. Save actions,
   manual batches and restores ask for confirmation.
3. Back up the library, then verify a restore on disposable media. Enable
   scheduled protection before relying on upgrades. Ordinary upstream upgrades
   can be active even when the new modules are off.
4. Enable instance actions only after verifying the exclusions and limits.
   Apply one title. Check Activity and the live Arr profile. Try **Restore**
   in the title details. A profile change alone does not request a download.
5. Inspect a release search before enabling storage actions. Leave automatic
   selection off until the results and protection checks meet your requirements.
   **Pause all** stops new Chix work globally. It cannot revoke an already
   submitted Arr command, stop independent imports or pause unrelated upstream
   sync, cleanup or rename jobs.

## Rule evaluation

Higher numeric priority comes first. Ties follow the listed order. AND requires
every child, OR requires one, and NOT negates the conjunction of its children.
To negate an OR, place it inside a NOT group. A missing operand is unknown,
including under NOT. A known false in AND or known true in OR can still decide
the group. An unresolved higher-priority rule holds the current profile.
Use **is unknown** to deliberately handle absent fields. An empty list supplied
by a provider is distinct from an absent field. List matching is case-insensitive.
Dates use UTC calendar days. Within-last excludes future values. Size units are
decimal GB and MB. Runtime is in minutes.

For example, to move large films into a compact profile, use an AND group with
**Size GB greater than 25** and **Monitored equals True**. Give it a higher
priority than the ordinary genre rules. Use an exit condition based on a
different, stable attribute if a successful replacement would otherwise undo
the assignment. When a profile has an exit gate, it stays assigned until that
gate evaluates true. An unmet exit gate takes precedence over new entries.

The default fallback leaves unmatched titles unchanged. Per-run and rolling
24-hour budgets include manual changes. Automatic changes obey the configured
cooldown and block a return for the longer of 30 days or twice the cooldown.
Repeated cycles require manual intervention. External profile changes block
further automatic changes until reviewed. A manual override can bypass the
cooldown, but still respects locks, exclusions, outstanding replacements and
limits. Use **Lock** for a permanent hold. A blank manual selection does nothing.

### Metadata coverage

| Source            | Available information and caveats                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Radarr            | Titles, release dates, ratings and vote counts, studio, collection, status, language, runtime, genres, IDs, file quality and score, codec, HDR, file dates, tags and free space where returned                                                                                                                                                                                                                        |
| Sonarr            | Series status and type, network, air dates, episode and season totals, aggregate file metrics, ratings, tags, free space and available file details. A profile applies to the whole series. File scores are averaged for previews and assessed individually for replacements. Shared file bytes are divided over associated episodes.                                                                                 |
| Optional TMDB     | Production companies and countries, original title, keywords, credits, creators, popularity and votes where available. Uses a read token from the instance or existing Profilarr TMDB settings. TVDB lookup must resolve uniquely. Up to 50 uncached titles per pass with request spacing and cooldown on failure. Follow [TMDB terms](https://www.themoviedb.org/api-terms-of-use).                                  |
| Optional Tautulli | Requires a server supporting the API-key header, version 2.18.0 or later. [Library media information and activity](https://github.com/Tautulli/Tautulli/wiki/Tautulli-API-Reference) are matched by unique title and year within a designated section. Plays, last played time and playing state reflect that section. Watched means a reported play, not a completion threshold. No guessed zero for missing counts. |

Provider fields may be absent. Provider results have a configurable lifetime.
TMDB work rotates through the library in batches of up to 50 titles and
remembers its position across restarts. Allow a cache lifetime long enough to
cover all batches. Expired details are unknown until refreshed.
Refreshing from Arr bypasses the Arr cache but retains unexpired provider data.
This product uses the TMDB API but is not endorsed or certified by TMDB.
Streaming subscriptions, Plex favorites, Plex collections, user-specific
ratings and provider-specific viewing progress are not imported.

## Subtitle Protection

Mount `/subtitle-backup` persistently. Backups and imports are scoped to the
configured instance and identified by the Arr item ID, external identity,
episode set where relevant, and prior file ID. The catalog also records the
original filename, edition, path, checksum, language, flags, origin and sync
state. Origins default to unknown. A language does not identify how a track was
created. **Mark corrected** pins a version and marks its origin manual.

Supported external files are SRT, VTT, ASS, SSA, SUB/IDX, SUP, SMI and SBV
next to their media file. Use names such as `Film.sv.srt`, `Film.en.forced.srt`
or `Episode.swe.sdh.ass`. Normal, forced, hearing-impaired and combined flags
remain distinct. Unknown-language tracks are archived for manual review.
Single sidecars over 128 MiB, symlinks, invalid paths, empty files, partial
IDX sets and mismatched video sizes fail verification. A supported subtitle in
the media directory without a matching video basename blocks protected searches.
Files in nested subtitle folders are outside automatic matching. Check these
separately before using upgrades.

An initial backup reads and verifies every matched file. Scheduled reconciliation
checks the inventory and modification times, then rechecks content when changed
or at least daily. Each manual run and each protected live search re-reads and
verifies the matching bytes. Hash objects are shared across versions. A new
file or path starts a settlement window. A later pass checks file stability,
uses read-only ffprobe inspection and compares external and embedded language
categories. The effective delay depends on the scan interval. Failed import
checks back off and eventually flag review. Missing videos never cause a write.
The watcher is a best-effort wake-up signal. Periodic scans remain necessary.

Swedish is always eligible when a matching category is missing. Other restore
languages are comma-separated two-letter codes. English can prefer embedded
tracks, always preserve external tracks, prioritize corrected tracks or leave
extraction to Bazarr. External conflicts are skipped or flagged. Chix never
automatically deletes a sidecar, forces extraction, or overwrites a conflicting
file. New files are published using a no-clobber hard link. A different edition
or episode grouping blocks automatic reuse. Check unidentified cuts manually.

The default retention is unlimited. **Apply retention** explicitly removes
eligible older versions per media identity, file ID and filename, keeping the
newest and pinned versions, pending imports and paired formats. A shared
object is removed only after its last catalog reference disappears. A failed
job never initiates retention. Preserve snapshots before pruning.

### Events and Bazarr

With authentication on, create a scoped Profilarr API key granting **Subtitle
Events → Write**. Configure an Arr Connect webhook for import/upgrade and rename,
or use an Arr custom script that forwards the corresponding JSON via POST.
Send the key only in the `X-Api-Key` header. Use a private HTTPS endpoint.

```text
https://your-host/api/v1/arr/INSTANCE_ID/import
```

The endpoint accepts Test, Download, Rename, MovieFileDelete and EpisodeFileDelete
events. The JSON must include the normal `movie.id` or `series.id` for non-test
events. Duplicate event fingerprints are coalesced for seven days. Events only
wake a fresh scan. Payload paths are never used for filesystem writes. There
is no pre-deletion assumption. A subtitle created and removed between scans
may be unrecoverable after an independently initiated upgrade.

The optional adapter follows Bazarr master as inspected on 2026-12-18.
Test the installed server first. It sends `X-API-KEY` and rejects redirects.
The endpoint paths below are relative to the configured URL.

| Operation                    | Verified API and limits                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Connection                   | [GET /api/system/status](https://github.com/morpheus65535/bazarr/blob/master/bazarr/api/system/status.py) checks for a structured response.                                                                                                                                                                                                            |
| Disk scan and missing search | PATCH [movies](https://github.com/morpheus65535/bazarr/blob/master/bazarr/api/movies/movies.py) with radarrid or [series](https://github.com/morpheus65535/bazarr/blob/master/bazarr/api/series/series.py) with seriesid. Actions are scan-disk and separately enabled search-missing. The series operation can cover the entire series.               |
| Sync                         | [PATCH /api/subtitles](https://github.com/morpheus65535/bazarr/blob/master/bazarr/api/subtitles/subtitles.py) uses the mapped indexed path, movie or episode ID, language, forced and HI flags. Chix requests this only for restored SRT files with a single media association. The reference defaults to Bazarr's selection or the first audio track. |

Before requesting sync, Chix looks up the movie or episode in Bazarr with
[GET /api/movies](https://github.com/morpheus65535/bazarr/blob/master/bazarr/api/movies/movies.py)
or [GET /api/episodes](https://github.com/morpheus65535/bazarr/blob/master/bazarr/api/episodes/episodes.py).
The identifiers and mapped video and subtitle paths must agree. Scheduled
protection retries a delayed scan or index check with increasing delays for up
to five total attempts, including across restarts. Chix never automatically
repeats a sync request after an uncertain response.

Older versions may lack operations or require other mappings. Check Activity and
Bazarr's library, rescan, and check timing manually. A successful response or
a changed checksum does not certify synchronization. Never discard the original
until reviewed. Non-SRT or multi-episode sync and forced extraction are left
to the operator. Other providers are not required for local backups.

## Storage Overview and Activity

The overview totals files reported by each scanned instance. Shared media
reported by two instances counts twice. Sonarr detail scans require per-series
requests and can take several minutes. Use the same interval for scheduled
protection and automation, allowing enough time for a full pass.

In Preview, expand a title and select **Inspect releases**. Choose a season
for Sonarr. This consumes one interactive search even if every result is
rejected. Inspect the returned rejection reasons and preferred range. An
approved replacement performs another live search and compares the same
candidate, current profile, file IDs, sizes and scores before requesting a grab.
The existing score is recomputed from matched custom formats under the current
profile when possible. Arr must explicitly approve downloading with no rejection
or temporary rejection, a permitted quality group and adequate score gain. A
missing size blocks selection. Codec and HDR filters depend on release name and
custom format tokens, which cannot verify the actual contents before import.

For a pack, require a complete monitored mapping and all affected files to be
present. Chix checks each ID, season and episode number against Sonarr's
[mappedEpisodeInfo](https://github.com/Sonarr/Sonarr/blob/main/src/Sonarr.Api.V3/Indexers/ReleaseResource.cs).
Versions that omit these details cannot submit packs. Mixed seasons, duplicate
episodes and partial multi-episode files are blocked. Count each file once.
Absolute and percentage savings use aggregate bytes. Size limits and preferred
ranges use the estimated episode average, multiplied by reference minutes
divided by runtime when scaling is enabled. A 6 GB four-episode pack averages
1.5 GB per episode. The actual episodes can differ. The quality profile remains
series-wide.

The automatic pass rotates through large titles and inspects at most one title
per eligible run. It skips runs that made profile changes. Quotas are per
instance over rolling 24-hour windows. Concurrent slots include submitted and
uncertain operations. A lost response never causes an automatic retry of a
grab. Check the Arr queue and history before acknowledging unresolved work.
The slot clears when a scan sees changed file IDs for all matching identities.
Confirmed savings require matching scene names and measured imported bytes.
Other changes are recorded as unattributed and excluded from confirmed totals.
Physical free space can differ due to hard links, parity or recycling settings.

The existing Upgrades page still uses Arr's ordinary search commands. It
participates in the subtitle gate when enabled. Its own filters, limits and
cooldowns are independent of candidate-specific storage rules. Avoid running
both search schedules against the same titles. Neither path removes a video,
edits an Arr database or forces a rejected grab.
