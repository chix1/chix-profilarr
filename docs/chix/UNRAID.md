# Install Chix-Profilarr on Unraid

This is an unofficial development build based on Profilarr v2.3.1. Use a disposable
library for the first run. The default Compose example builds both images from
source, leaves authentication on and mounts the media library read-only.

## 1. Prepare storage

Use three separate shares or subdirectories. Keep the subtitle objects outside the
media tree and keep a separate copy of the catalog in `/config`. The backup objects
alone do not contain the associations needed for automated restore.

| Unraid example                          | Container path     | Required access                            |
| --------------------------------------- | ------------------ | ------------------------------------------ |
| `/mnt/user/appdata/chix-profilarr`      | `/config`          | Read and write                             |
| `/mnt/user/data/media`                  | `/data/media`      | Read for backup, write for sidecar restore |
| `/mnt/user/data/assets/subtitle-backup` | `/subtitle-backup` | Read and write, persistent                 |

Create the folders first. Give the service UID and GID access to the backup
folder. The upstream entrypoint manages ownership only inside `/config`.
Grant write access to specific media subfolders only when testing restoration.
The backup and restore destinations must support hard links within each
directory. A failed link operation is reported and never falls back to overwriting.
Avoid symlinks, overlapping mounts and mounts writable by untrusted users.
Identify Arr and Bazarr by their reachable LAN URLs or Docker DNS names.

## 2. Choose a deployment

### Test the dev images

Use a fresh directory on an amd64 Unraid host with Docker Compose v2.
Download [compose.chix.yml](../../compose.chix.yml) there. The dev channel
uses the two images built by the same successful manual validation run.
Keep the dev configuration and backup catalog separate from production.
Create the media and backup directories first and adjust the example
`.env` file to your test shares.

```dotenv
CHIX_IMAGE=ghcr.io/chix1/chix-profilarr:dev
CHIX_PARSER_IMAGE=ghcr.io/chix1/chix-profilarr-parser:dev
CHIX_CONFIG=/mnt/user/appdata/chix-profilarr-dev
CHIX_MEDIA=/mnt/user/data/chix-test/media
CHIX_BACKUPS=/mnt/user/data/chix-test/subtitle-backup
CHIX_ACCESS=ro
WEBUI_PORT=6868
PUID=99
PGID=100
UMASK=002
TZ=Europe/Stockholm
AUTH=on
```

If GHCR requires authentication, use `docker login ghcr.io -u YOUR_GITHUB_NAME`
and enter a [classic token with read:packages](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry)
at the password prompt. Keep tokens out of the Compose and environment files.

```sh
docker compose -p chix-dev -f compose.chix.yml config --images
docker compose -p chix-dev -f compose.chix.yml pull
docker compose -p chix-dev -f compose.chix.yml up -d --no-build --wait
docker compose -p chix-dev -f compose.chix.yml ps
```

Confirm both image names end in `:dev` before starting. Use the same
`-p chix-dev` option for later commands. Open `http://UNRAID-IP:6868`,
complete account setup, then continue with section 3. A read-only filesystem
does not prevent API requests to Arr. Use disposable Arr instances for write
tests. Pull both images together when updating. For a reproducible installation,
replace the two tags with the matching image digests from the Actions summary.

### Build from the repository

On an amd64 Docker host with Compose v2 and Git, use the Unraid terminal or
an equivalent Compose project directory.

```sh
git clone https://github.com/chix1/chix-profilarr.git
cd chix-profilarr
git remote add upstream https://github.com/Dictionarry-Hub/profilarr.git
git rev-parse HEAD
```

Save the following as `.env` beside `compose.chix.yml`. Change the paths,
user IDs, port and timezone to fit your server. Record the commit printed above
as `CHIX_COMMIT` so the source link refers to this exact revision.

```dotenv
CHIX_CONFIG=/mnt/user/appdata/chix-profilarr
CHIX_MEDIA=/mnt/user/data/media
CHIX_BACKUPS=/mnt/user/data/assets/subtitle-backup
CHIX_ACCESS=ro
PUID=99
PGID=100
UMASK=002
TZ=Europe/Stockholm
WEBUI_PORT=6868
AUTH=on
```

```sh
export CHIX_COMMIT="$(git rev-parse HEAD)"
docker compose -f compose.chix.yml config --quiet
docker compose -f compose.chix.yml up -d --build --wait
docker compose -f compose.chix.yml ps
```

Open `http://UNRAID-IP:6868` using the chosen host port and complete the upstream
account setup before exposing the service. Put a TLS proxy in front of remote
access. Set `ORIGIN` to the external scheme, hostname and port when proxied.
The parser listens on port 5000 only on the Compose network. Keep both services
on the same revision. Neither privileged mode nor a Docker socket is required.
The Dockerfiles retain the upstream Linux arm64 build path, but the fork workflow
currently verifies and releases amd64 only.

If using Unraid's Docker template UI, build the local images first with Compose,
then use `chix-profilarr:local` and `chix-profilarr-parser:local` on the same
custom bridge. Set `PARSER_HOST` to the parser container name and `PARSER_PORT` to 5000. Configure the mounts and environment above. Keep port 6868 inside the
container. Changing the container port also requires changing `PORT`. Set
`CHIX_MEDIA_ROOT` and `CHIX_BACKUP_ROOT` if using different container paths.

## 3. Verify before enabling automation

1. Check `/api/v1/health` and sign in. Use Profilarr's normal Arr instance and
   Sync pages to configure Radarr or Sonarr and create or import quality profiles.
   A new instance can apply Profilarr's existing default delay profile. Use
   disposable instances when testing.
2. Open **Arr instance → Automation → Subtitle Protection**. Set the Arr prefix
   for the mounted media root. For example, with Arr path `/movies/A/A.mkv`
   and local path `/data/media/A/A.mkv` enter `/movies`. Bazarr's prefix is
   its view of the same root. Use one prefix per instance.
3. Save, run **Back up library**, inspect the catalog and resolve missing
   inventories and failed checks. Check that the host backup share has
   checksum-named objects. Stop and start the container and verify the same catalog.
4. To test restore, give a disposable media subtree write access, set
   `CHIX_ACCESS=rw` and recreate the service. Verify manual recovery of a test
   subtitle under a new video basename. Read the [operations guide](OPERATIONS.md)
   before enabling any schedules. Keep real media read-only until satisfied.
5. For shutdown use `docker compose -f compose.chix.yml stop`. Persist all three
   mounts. See [backup and upgrades](UPGRADING.md) before changing versions.

Do not put credentials into the source tree, build arguments or image layers.
Enter integration keys in the authenticated UI. The configuration database and
local backup archives contain secrets. Restrict access to their host paths.
Upstream `*_FILE` handling is retained for supported process environment secrets.
