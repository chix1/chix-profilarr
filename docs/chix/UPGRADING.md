# Backup, rollback and upstream maintenance

## Before changing versions

Pause Chix actions in Automation, check active Arr downloads and wait for imports.
Stop the app before copying `/config` and `/subtitle-backup` as a matched pair.
Snapshot both at the same time and store the copy off the server. Preserve file
ownership and access restrictions. Keep a separate backup of the media library
if you need video rollback. The subtitle vault contains no video.

A local Profilarr backup includes the SQLite catalog and credentials. Web downloads
sanitized for sharing remove the Chix tables including provider secrets, paths and
history. Neither kind of configuration archive contains the external checksum
objects. Treat all local backups as confidential.

For an existing Profilarr v2 installation, begin with a copy of the configuration.
Never point two containers at the same writable database. Retain the old image,
optional parser and untouched config. First boot runs the 76 upstream migrations and
idempotently creates separate `chix_*` tables. Profiles, PCDs, users and login
settings remain under Profilarr. Chix schedules begin disabled. Review existing
upstream upgrades independently. Test profile sync and a dry run on a staging
copy with isolated Arr endpoints before switching production over.

To update an installation built from source, fast-forward the deployment checkout
to the reviewed revision, export `CHIX_IMAGE=chix-profilarr:local` and set `CHIX_COMMIT` to its full commit hash, rebuild with
`docker compose -p chix-dev -f compose.chix.yml -f compose.dev.yml up -d --build --wait chix` and verify health, login,
the catalog and preview. To roll back, stop the new services, restore the matched
pre-upgrade snapshot and start the corresponding older app and any optional parser. Reconcile
Arr separately. A database rollback does not undo remote actions.

## Merge a future stable Profilarr release

Use the [upstream releases](https://github.com/Dictionarry-Hub/profilarr/releases)
page to confirm a stable tag. Rehearse on an integration branch. Replace
`NEW_STABLE_TAG` below with the verified v2 tag.

```sh
git remote -v
git fetch origin main
git fetch upstream --tags
git switch -c merge-profilarr origin/main
git diff --stat v2.3.1 NEW_STABLE_TAG
git merge --no-ff --no-commit NEW_STABLE_TAG
```

If upstream is missing, add it once with
`git remote add upstream https://github.com/Dictionarry-Hub/profilarr.git`.
Preserve the merge parents. Compare the implementation with
[issue 369](https://github.com/Dictionarry-Hub/profilarr/issues/369) before
enabling two rules engines. Review the Arr clients, upgrade command guard,
job registry, Svelte navigation, backup sanitizer, generated OpenAPI files,
schema initialization and Dockerfile. Retain the inactive upstream release
workflows outside `.github/workflows`. Resolve changes in the source YAML
before regenerating API artifacts.

Use the versions in `.tool-versions` on Linux. Run these checks before committing.

```sh
deno ci
deno run -A npm:@sveltejs/kit sync
deno task generate:api-types
deno task lint
deno task check
deno task test unit
docker compose -f compose.yml -f compose.dev.yml build
```

Review any lockfile changes against the upstream tag. Run integration and
end-to-end suites relevant to changed upstream components with the prerequisites
in [upstream contributing notes](../CONTRIBUTING.md). Check a restored copy
of a real config and disposable media. Update the baseline, parser version,
migration notes and changelog. Commit the merge and submit it for review.
Do not force-push shared history or push upstream tags.

## Distribution

The release workflow builds both images. Only the app runs by default.
Manual validation without publishing also pulls the public `:dev` app and
runs the disposable library test without a parser. Branch pushes and pull requests test
without publishing. A manual Chix validation run on `main` with `publish_dev`
enabled runs the unit suite, browser checks and a disposable library against
real Radarr, Sonarr and Bazarr containers. Only after success does the separate
publish job load the tested images, push both `:dev` tags and compare the pulled
image IDs to the originals. Find the digests in the run summary. The live test
uses synthetic files, public metadata, disabled searches and no download client.
It exercises profile changes and reversal, Swedish sidecar recovery and Bazarr
indexing. Subtitle timing and real downloads require separate verification.

The separate `chix-vMAJOR.MINOR.PATCH` release path in
[Chix validation](../../.github/workflows/chix.yml) requires both tests and container
smoke checks. Configure reviewers for the GitHub `release` environment before
issuing release tags. The workflow loads the exact tested artifacts, then tags
both `ghcr.io/chix1/chix-profilarr` and `ghcr.io/chix1/chix-profilarr-parser`
with the version and `latest`. There is no assumption that these tags exist yet.

Keep the AGPL-3.0 license, copyright and change notices. The in-app source link
uses the build commit in the public repository. If you distribute a different
build or run other modifications for remote users, publish the matching source,
build files and changes, and update that link to your accessible revision.
