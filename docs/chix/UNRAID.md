# Install Chix-Profilarr on Unraid

Run **one container** using `ghcr.io/chix1/chix-profilarr:dev` on amd64 Unraid.
This unofficial Profilarr v2.3.1 fork connects to your existing Radarr, Sonarr
and optional Bazarr services. Dynamic Profiles, CF scoring, Storage Overview
and Subtitle Protection work without the parser. The parser enables the
upstream Custom Format and quality profile testing tools.

The Adaptive Quality baseline is part of **Arr → instance → Automation → Dynamic
Profiles**. Its rules start with automation off and target tiers that you map to your
existing Quality Profiles. Read the [baseline guide](ADAPTIVE.md) before enabling profile
application. No extra container is required.

Use a separate test library first. A read-only media mount protects against
filesystem writes from Chix. It still allows API requests to Arr.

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

### Unraid Docker tab

Select **Docker → Add Container**. Set **Name** to `chix-profilarr-dev`,
**Repository** to `ghcr.io/chix1/chix-profilarr:dev` and **Network Type** to
`bridge`. Leave privileged mode off. Add these mappings using
**Add another Path, Port, Variable, Label or Device**.

| Type     | Container          | Example host value                         | Access              |
| -------- | ------------------ | ------------------------------------------ | ------------------- |
| TCP port | `6868`             | `6868`                                     | Web UI              |
| Path     | `/config`          | `/mnt/user/appdata/chix-profilarr-dev`     | Read/write          |
| Path     | `/data/media`      | `/mnt/user/data/chix-test/media`           | Read-only initially |
| Path     | `/subtitle-backup` | `/mnt/user/data/chix-test/subtitle-backup` | Read/write          |

Set the variables `PUID=99`, `PGID=100`, `UMASK=002`, `TZ=Europe/Stockholm`
and `AUTH=on` as appropriate for your shares. Leave both parser variables
unset. No port 5000 or Docker socket is needed. Apply the template,
open `http://UNRAID-IP:6868` and create the first account. Continue with
section 3. Use your server's LAN address for services outside this container.

### Test the dev images

For Compose v2, download only [compose.chix.yml](../../compose.chix.yml)
to a fresh directory. This file pulls a single public app image by default.
Create the folders first. Save the following as `.env` beside the file and
adjust the host paths to your test shares.

```dotenv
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

```sh
docker compose -p chix-dev -f compose.chix.yml config --images
docker compose -p chix-dev -f compose.chix.yml pull
docker compose -p chix-dev -f compose.chix.yml up -d --wait
docker compose -p chix-dev -f compose.chix.yml ps
```

The first command should show only `ghcr.io/chix1/chix-profilarr:dev`.
Open `http://UNRAID-IP:6868` and create the first account. Use the same
project name (`-p chix-dev`) for later commands. Change only the host port
if 6868 is in use. Set `ORIGIN` to the external scheme, hostname and port
when proxied. Use a TLS proxy for remote access.

### Switching from two containers

Keep your existing project name, app configuration, backup catalog and host
paths. Stop the old parser using the previous Compose file before replacing
that file, or stop the parser in Unraid. Remove `PARSER_HOST` and `PARSER_PORT`
from the app template. Remove any parser dependency and `CHIX_PARSER_IMAGE`
from your custom deployment. Recreate only the app using the same mounts.
For the previous `chix-dev` project, use the commands above. Check health
and the backup catalog before removing the stopped parser. Keep all data
volumes. The existing app image already supports this setup.

### Optional testing tools

Only if you want the upstream testing tools, download
[compose.chix.parser.yml](../../compose.chix.parser.yml) alongside the
standalone file. The extra file adds the parser, sets the internal hostname
and waits for parser health. Port 5000 stays inside the Compose network.

```sh
docker compose -p chix-dev -f compose.chix.yml -f compose.chix.parser.yml pull
docker compose -p chix-dev -f compose.chix.yml -f compose.chix.parser.yml up -d --wait
```

For the Unraid Docker tab, put both containers on the same custom bridge.
Use `ghcr.io/chix1/chix-profilarr-parser:dev` with name `chix-parser`,
then set `PARSER_HOST=chix-parser` and `PARSER_PORT=5000` on Chix.
Keep both images on matching versions when using this option.

### Build the app from source

Use a fresh checkout with Git and Compose v2. Prepare `.env` as above.
The build override supplies the Dockerfiles. Select just `chix` to leave
the parser out of the build and startup.

```sh
git clone https://github.com/chix1/chix-profilarr.git
cd chix-profilarr
export CHIX_IMAGE=chix-profilarr:local
export CHIX_COMMIT="$(git rev-parse HEAD)"
docker compose -p chix-dev -f compose.chix.yml -f compose.dev.yml up -d --build --wait chix
```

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
4. To test restore, make only the disposable media mount writable in the
   Unraid template or set `CHIX_ACCESS=rw` in Compose. Recreate the service. Verify manual recovery of a test
   subtitle under a new video basename. Read the [operations guide](OPERATIONS.md)
   before enabling any schedules. Keep real media read-only until satisfied.
5. Stop the app in Unraid or use `docker compose -p chix-dev -f compose.chix.yml stop`.
   Persist all three mounts. See [backup and upgrades](UPGRADING.md) before changing versions.

Do not put credentials into the source tree, build arguments or image layers.
Enter integration keys in the authenticated UI. The configuration database and
local backup archives contain secrets. Restrict access to their host paths.
Upstream `*_FILE` handling is retained for supported process environment secrets.
