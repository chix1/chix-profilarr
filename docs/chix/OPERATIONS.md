# Operator guide

Start with [installation](UNRAID.md). Profiles come from normal Profilarr
databases and Arr sync. Open **Arr instance → Automation** to assign them with
Dynamic Profiles. The [Adaptive Quality baseline](ADAPTIVE.md) describes the
shipped rules and their default profiles.

## First run

1. Keep profile actions and schedules off. Preview the baseline or your own
   rules. Expand a title to see its source fields and any blockers.
2. Save the settings, refresh from Arr, and compare the selected titles to the
   actual instance. Lock titles you never want changed.
3. Enable profile changes for the instance only after verifying the exclusions
   and limits. Apply one title. Check Activity and the live Arr profile. Try
   **Restore** in the title details. A profile change alone does not request a
   download; Arr's own upgrade settings and the Upgrades page decide that.
4. **Pause all** stops new Chix work globally. It cannot revoke an already
   submitted Arr command or pause unrelated upstream sync, cleanup or rename jobs.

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
different, stable attribute if a smaller download would otherwise undo the
assignment. When a profile has an exit gate, it stays assigned until that
gate evaluates true. An unmet exit gate takes precedence over new entries.

The default fallback leaves unmatched titles unchanged. Per-run and rolling
24-hour budgets include manual changes. Automatic changes obey the configured
cooldown and block a return for the longer of 30 days or twice the cooldown.
Repeated cycles require manual intervention. External profile changes block
further automatic changes until reviewed. A manual override can bypass the
cooldown, but still respects locks, exclusions and limits. Use **Lock** for a permanent hold. A blank manual selection does nothing.

### Metadata coverage

| Source            | Available information and caveats                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Radarr            | Titles, release dates, ratings and vote counts, studio, collection, status, language, runtime, genres, IDs, file quality and score, codec, HDR, file dates, tags and free space where returned                                                                                                                                                                                                                        |
| Sonarr            | Series status and type, network, air dates, episode and season totals, aggregate file metrics, ratings, tags, free space and available file details. A profile applies to the whole series. File scores are averaged for previews. Shared file bytes are divided over associated episodes.                                                                                                                            |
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

### Controlled replacements

Turn on **Only Upgrades may replace files that already exist** before changing the profile of a
whole library. The first check stops monitoring every movie and episode that has a file, so a new
profile cannot start mass downloads through RSS. Missing and future items stay monitored. Wait for
the entry in Activity before assigning profiles.

In Upgrades, do not filter movies on `Monitored`. Movie releases are chosen from an interactive
search and must respect the saving limits. Sonarr chooses series releases itself: a series is only
searched when its tier's target size would save enough, and Quality Definitions limit each file.
If a search is interrupted, its series is closed again by a later check, within two hours and one
check interval.

New titles are found by comparing the library with the previous check. The first check only records
what exists. A search skips Arr's delay profile, so releases younger than a day are left to RSS.

## Storage Overview and Activity

Storage Overview is read only. It never starts searches, downloads, replacements
or file changes. It totals files reported by each scanned instance, broken down
by Quality Profile, codec and resolution, and lists the largest titles. Shared
media reported by two instances counts twice. Physical free space can differ due
to hard links, parity or recycling settings. Sizes use decimal units
(1 TB = 1,000 GB); hover a value for the exact byte count.

The estimated size and difference come from the last saved Dynamic Profiles
evaluation and use the tier targets in GB per hour. They are estimates, not file
sizes. Shrinking existing files is left to Arr: use Quality Profiles, Custom
Format scores and the Upgrades page.

Activity lists open actions and the latest 200 records. Check the Arr queue and
history before acknowledging an unresolved profile write.
