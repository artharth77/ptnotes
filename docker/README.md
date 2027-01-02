# PTNotes Docker

Run the PTNotes headless web server (`src/main/server/index.ts`) in Docker —
plain Node 24, no Electron/Chromium.

See the [root README](../README.md#docker) for how to build the image. This file
covers configuration, starting/stopping and HTTPS.

## Files

| File | Purpose |
|---|---|
| `docker-compose.yml` | `ptnotes` service + optional `nginx` HTTPS proxy (`proxy` profile) |
| `nginx.conf` | Reverse-proxy config (SSE-safe, 128 MB body cap, HTTPS + HTTP→HTTPS redirect) |
| `gen-cert.sh` | Generates a self-signed certificate into `certs/` |
| `build-docker.sh` | Builds `linux/amd64` + `linux/arm64` images (default tag `local`; `--latest` adds `:latest`, `--tag <tag>` picks one; `--push` pushes all selected tags) |
| `certs/` | TLS certs (`fullchain.pem`, `privkey.pem`) — generated, gitignored |

**All commands below assume you are inside this `docker/` directory**
(`cd docker` from the repo root), so they don't pass
`-f docker/docker-compose.yml`.

## Quick start

```bash
docker compose up -d --build
docker compose logs ptnotes   # prints the access link
```

Open <http://127.0.0.1:9380>. By default the direct port is bound to loopback
only (`PTNOTES_BIND=127.0.0.1`).

### From a prebuilt image (no source checkout)

Copy this `docker/` folder to the server and pull the default published image
(skip `--build`):

```bash
docker compose up -d
```

Use a different image/tag with `PTNOTES_IMAGE=artharth/ptnotes-web:0.29.0 docker compose up -d` (or any tag/registry).

The compose file's `build.context: ..` is only used when you build locally.

## Configuration

Environment variables can be put in a `.env` file next to `docker-compose.yml`
(or exported in the shell):

| Variable | Default | Meaning |
|---|---|---|
| `PTNOTES_TOKEN` | random | Fixed access code. Unset → a random code is printed in `docker compose logs ptnotes`. |
| `PTNOTES_NO_AUTH` | unset | `1`/`true` disables the access code (trusted networks only). |
| `PTNOTES_NOTES_DIR` | `~/.ptnotes/notes` | Host directory bind-mounted to `/data/notes` (projects root). |
| `PTNOTES_BIND` | `127.0.0.1` | Host interface for the direct HTTP port. Use `0.0.0.0` to expose plain HTTP on the LAN. |
| `PTNOTES_HOST_PORT` | `9380` | Host port mapped to the container's HTTP port 9380. |
| `PTNOTES_IMAGE` | `artharth/ptnotes-web:latest` | Image tag used by compose (override to use a different tag/registry). |
| `PTNOTES_HTTP_PORT` | `8080` | Host port for nginx HTTP (redirects to HTTPS). |
| `PTNOTES_HTTPS_PORT` | `8443` | Host port for nginx HTTPS, also used in the HTTP→HTTPS redirect. |

Inside the container the server uses `PTNOTES_HOST=0.0.0.0`,
`PTNOTES_PORT=9380`, `PTNOTES_DATA_PATH=/data/config` and
`PTNOTES_DOC_PATH=/data/notes` (set in the compose file). The server also
accepts CLI flags (`--token`, `--no-auth`, `--doc-path`, …) which take
precedence over env, e.g. override `command` in a compose override file if you
need them.

### Persistence

- **Config/state** (`/data/config`): settings, AI provider keys, MCP server
  config, bots DB. Stored in the Docker named volume `ptnotes-config` (not in
  the repo).
- **Notes/projects** (`/data/notes`): bind-mounted from `~/.ptnotes/notes` by
  default; set `PTNOTES_NOTES_DIR=/absolute/path` to change it. On first start
  the container entrypoint creates the mount directories if needed and fixes
  their ownership to the container's `node` user (uid 1000), so Docker creating
  a root-owned `~/.ptnotes/notes` (e.g. on WSL/Linux) no longer blocks writes.
  Optionally `mkdir -p ~/.ptnotes/notes` beforehand so the parent directory is
  created by your host user.

## HTTPS (optional `proxy` profile)

TLS is terminated by nginx, which is only started with the `proxy` profile:

```bash
./gen-cert.sh localhost 192.168.1.20      # self-signed, SANs for given names/IPs
docker compose --profile proxy up -d --build
```

- Open <https://localhost:8443> (or `https://192.168.1.20:8443`); HTTP on
  `:8080` redirects to HTTPS.
- Replace `certs/fullchain.pem` + `certs/privkey.pem` with a
  CA-issued certificate for production (and add an ACME challenge location to
  `nginx.conf` if using Let's Encrypt).
- Use standard ports with
  `PTNOTES_HTTP_PORT=80 PTNOTES_HTTPS_PORT=443 docker compose --profile proxy up -d`.
- With the proxy enabled the direct HTTP port stays loopback-only unless
  `PTNOTES_BIND` is overridden. For proxy-only exposure, remove the `ports:`
  block from the `ptnotes` service.

## Common commands

```bash
docker compose up -d              # start
docker compose up -d --build      # rebuild + start
docker compose --profile proxy up -d
docker compose ps
docker compose logs -f ptnotes
docker compose restart ptnotes
docker compose down               # stop + remove containers (volumes kept)
docker compose pull && docker compose up -d  # update a prebuilt image
```

`down` keeps the `ptnotes-config` volume and your notes directory. To remove
config too, run `down -v` (deletes the named volume and its secrets).
