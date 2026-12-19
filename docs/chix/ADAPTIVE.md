# Chix – Adaptive Quality v1

The baseline lives inside **Arr → instance → Automation → Dynamic Profiles**. It is not a
separate page or engine. It consists of:

- **Ordinary Dynamic Profiles rules** (M02–M15 for Radarr, T02–T13 for Sonarr). They are
  listed, enabled, reordered and edited in the normal rule builder.
- **Classification fields** that every rule can use: Visual Class, Audience Class, Relevance,
  Storage Class, Rating source, Total runtime, Estimated Cinematic GB, Within Cinematic
  budget and Verified visual award.
- **Tiers**: seven logical profiles (Movie – Cinematic, Premium, Standard, Compact and TV –
  Cinematic, Standard, Compact). A rule can target a tier or a Quality Profile directly.

Everything is edited in the same tab, in five sections: **Rules**, **Tiers**, **Visual Class**,
**Audience Class** and **Timing & stability**. One **Save settings** button saves it all.

The baseline assigns existing Quality Profiles only. It does not create or change profiles,
Custom Format scores or media files, and it never searches or downloads. No Plex data,
viewing history, AI classification or synopsis analysis is used.

## First use

1. A new instance, or one without rules, starts with the baseline rules. Automation stays off.
   Existing rules are never replaced. To switch to the baseline, use **Use baseline**.
2. Open **Tiers**. Each tier defaults to a community profile (below). Link the database
   in Profilarr and sync the profile to this Arr; the tier then maps itself and keeps the
   stable profile ID. Choose any other profile to override it. An unmapped tier is
   previewed but never applied.
3. Optional: under **Rules → Metadata**, turn on TMDB and enter a token (v3 API key or v4
   read token), or rely on the Profilarr token. Save, then press **Verify TMDB keywords and
   genres**. Keywords are only used after their TMDB ID is verified.
4. Press **Preview changes**. Nothing is written to Arr. Use **Why this profile** on a title
   to see the classification, every rule in order and the metadata used.
5. Apply manually from Preview, or turn on **Apply profile rules on schedule** together with
   the instance switch.

## Default Quality Profiles

| Tier              | Database    | Quality Profile   |
| ----------------- | ----------- | ----------------- |
| Movie – Cinematic | Dumpstarr   | `Movies 2160p`    |
| Movie – Premium   | Dictionarry | `2160p Efficient` |
| Movie – Standard  | Dictionarry | `1080p Efficient` |
| Movie – Compact   | Dictionarry | `1080p Compact`   |
| TV – Cinematic    | Dumpstarr   | `TV 2160p`        |
| TV – Standard     | Dictionarry | `1080p Efficient` |
| TV – Compact      | Dictionarry | `1080p Compact`   |

A profile is identified by its database repository
([Dictionarry](https://github.com/Dictionarry-Hub/database),
[Dumpstarr](https://github.com/Dumpstarr/Database)) and its exact name. It must be selected for
sync to this Arr from that database and present in Arr. A same-named profile from another
database is never used. **Tiers** shows `Missing database` or `Missing quality profile` when a
dependency is unavailable; nothing else is substituted. Chix never edits these profiles:
Custom Format scores, qualities, release group tiers and upgrade settings stay as the
database defines them and keep syncing upstream.

The GB-per-hour targets are Chix's own estimates and budgets. They are independent of Custom
Format scores and Arr's Quality Definitions.

## Baseline management

| Button            | Effect                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use baseline      | Replaces the rules and classification values with the baseline. Tier mappings, overrides, locks and verified keywords are kept.                                            |
| Duplicate         | Saves the current rules and values as a named copy. **Load copy** brings it back as a draft.                                                                               |
| Reset to baseline | Restores the shipped rules and values. Mappings, overrides, locks and verified keywords are kept.                                                                          |
| Export / Import   | A JSON file with rules and values. Profile IDs, locks and overrides stay behind, so an import keeps this instance's mappings. A Radarr export is not imported into Sonarr. |
| Preview changes   | Previews the current draft, saved or not.                                                                                                                                  |

Loaded copies, imports and resets are drafts until you save. A new baseline version is never
applied automatically.

## Classification

**Visual Class** judges all genres together. First matching step wins: manual override,
verified visual award (movies), High keyword with a relevant genre, two visual candidate
genres, one visual candidate genre (Medium), Medium keyword, Strong Low keyword, Strong Low
genre, Medium genre, Low candidate genre, only neutral genres (Medium), otherwise Unknown.
Order and duplicates never matter. Unknown genres are never treated as Low. TV visual awards
raise the class one step, at most to High. Sonarr's TVDb genre names are mapped onto TMDB TV
genres where unambiguous (for example Action and Adventure both become Action & Adventure).

**Audience Class** uses IMDb when its rating and vote count are both valid, otherwise TMDB.
One source's rating is never combined with another's votes. Generic Sonarr ratings are not
treated as IMDb. Limits are inclusive. Alternative rules raise the class to at least High.
Swedish original language or Swedish origin multiplies all vote requirements by 0.20 once.
Missing ratings are Unknown, never Low.

**Relevance**: movies use the first digital release, then physical release, then premiere.
A digital or physical date more than 365 days after the premiere falls back to the premiere,
so restorations and new UHD releases never make a film new. Series use ordinary episodes only;
status alone never makes a series active.

**Storage**: total runtime of all known ordinary episodes, including known future ones.
Missing episode runtimes use the season median, the series median, then the metadata average.
Unknown runtime never qualifies for Cinematic. Estimates use the tier targets in GB per hour
and are never shown as actual file size.

## Stability

Rules that target a tier, and titles currently in a mapped tier, wait for a stable
recommendation: 7 days for upgrades and 30 days for downgrades by default. A changed
recommendation restarts the count. An unknown current tier uses the downgrade delay. A title
added after stability started may be assigned immediately. Enabling on an existing library
therefore never bypasses the waits. Selecting titles in Preview and applying them is the
explicit confirmation.

Hysteresis keeps a previously met audience condition down to 0.2 rating points and 10 % fewer
votes, from the same source only. It never extends release windows or budgets.

When TMDB is pending, or essential metadata that was available before disappears, the last
valid metadata is kept, the current profile is held and confirmation pauses. Confirmation
state survives restarts.

Daily re-evaluation runs on cached metadata, so a film crossing its 365-day mark is
re-evaluated without new requests.

## Manual exceptions

From Preview, set a **Visual Class override** (everything else still applies) or **lock a title
to a profile** (overrides all rules). Both are stored by TMDB/TVDb identity and survive
restarts, metadata refreshes and baseline resets. If a profile was changed directly in Arr after
an automatic assignment, the title is held for review and can be locked to Arr's profile with one
click. Overrides and locks are listed in Visual Class and Tiers.

## Metadata

| Field                    | Arr                                                  | TMDB                                       |
| ------------------------ | ---------------------------------------------------- | ------------------------------------------ |
| Identity                 | Movie TMDB/IMDb, series TVDb/IMDb                    | `/find` with an exact, unique match        |
| Genres                   | Names mapped to TMDB IDs, unknown names stay unknown | Exact genre IDs, preferred                 |
| Keywords                 | Not used for classification                          | Keyword IDs from the details request       |
| IMDb rating and votes    | Explicit IMDb pair only                              | Not supplied by TMDB                       |
| TMDB rating and votes    | Explicit TMDB pair                                   | `vote_average`, `vote_count`               |
| Original language        | Language name converted to ISO 639-1                 | `original_language`                        |
| Origin country           | Not available                                        | `origin_country`, production countries     |
| Movie release dates      | In cinemas, digital, physical                        | Appended `release_dates`, types 3, 4 and 5 |
| Series dates and status  | First aired, status, episode air dates               | Details and season episode lists           |
| Runtime and episodes     | Runtime, episode runtimes, all known episodes        | Season endpoints, `episode_run_time`       |
| Current profile and size | Profile ID and actual file sizes                     | Never inferred                             |
| Awards                   | Not available                                        | Manually maintained verified list          |

One request per title uses `append_to_response=credits,keywords,release_dates`; seasons are
fetched and cached separately. Requests are sequential and limited to 50 titles per batch. The
background job continues every minute while titles are pending. HTTP 429 stores the
Retry-After deadline; other failures back off. Expired metadata stays in use until a refresh
succeeds. Saving settings never clears TMDB metadata. Keys are never included in exports,
responses or logs. Cache lifetimes are set in Timing & stability.

The keyword catalog (136 keywords in baseline 2) ships with **no IDs**. Every keyword is inactive until **Verify TMDB keywords
and genres** finds exactly one TMDB keyword with the same name. Unresolved keywords are listed in
Visual Class for manual review. The same action compares the genre table with TMDB's official
lists and reports any difference. Awards start empty.

## Baseline 2

Twelve keywords never resolved to a TMDB keyword and were removed: interstellar travel,
interplanetary travel, galactic war, magical world, mythological creature, superpowers,
superhero universe, powered armor, large scale battle, deep sea exploration, ocean life and
situation comedy. Existing installations drop them on upgrade only while they still match the
shipped entry; edited or verified entries and your own keywords are kept. Reset never brings
them back. Unmapped tiers gain the default profiles above.

## Migration from the earlier adaptive page

The separate `/automation/adaptive` page and its JSON editor were removed. On first load, tier
mappings, Visual Class overrides, locks and verified keyword IDs saved there are carried over.
