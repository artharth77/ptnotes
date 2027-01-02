# PTNotes Web

Headless, browser-based PTNotes server — notes, kanban boards, project schedules, SQLite
databases, bots and an AI assistant, all inside one container.

- **Source code:** https://github.com/artharth77/ptnotes
- **Docker docs:** https://github.com/artharth77/ptnotes/tree/main/docker
- **License:** MIT

Images: `artharth/ptnotes-web` (`latest`, plus version tags such as `0.29.0`)  
Platforms: `linux/amd64`, `linux/arm64`  
Base: `node:24-slim` (no Electron or Chromium required)

## What's inside

PTNotes is an offline-first workspace organized by project (each project is a folder
of Markdown files on disk). The web server is the same application core as the desktop
app, served to any modern browser over HTTP + Server-Sent Events:

- **Notes** — WYSIWYG Markdown editor (TipTap) with raw mode, nested folders, wiki and
  Markdown links, incoming/outgoing links panel, image gallery, table of contents and
  full-text search.
- **Kanban boards** — multiple boards, drag-and-drop columns, card dialogs, comments,
  attachments, archive with bulk restore/delete.
- **Planner** — schedules with WBS trees, Gantt view, dependencies (FS/SS/FF/SF with
  lag), calendars, rollups, snapshots/history and Excel export.
- **Data workspace** — per-project SQLite databases with tables, views, saved queries,
  a SQL console, visual form designer and automatic backups.
- **AI assistant** — OpenAI-compatible chat (OpenAI, OpenRouter, Groq, LM Studio,
  Ollama, …) with project tools, PDF attachments, slash commands, skills, bots and
  scheduled jobs. API keys stay in the server's config directory, never in the browser.
- **Toolsets** — browser tools and configured external MCP servers, plus a built-in
  MCP server over a loopback-only port by default.

## Quick start (Docker Compose)

Create `docker-compose.yml`:

```yaml
services:
  ptnotes:
    image: artharth/ptnotes-web:latest
    restart: unless-stopped
    environment:
      PTNOTES_TOKEN: ${PTNOTES_TOKEN:-}
    ports:
      # Reachable on all host interfaces. Use '127.0.0.1:9380:9380' to restrict
      # direct access to the Docker host itself.
      - '9380:9380'
    volumes:
      - ptnotes-config:/data/config
      - ${HOME}/.ptnotes/notes:/data/notes

volumes:
  ptnotes-config:
```

Then:

```bash
docker compose up -d
docker compose logs ptnotes   # prints the access link
```

Open <http://localhost:9380> (on the machine running Docker) and sign in with the
printed access code (or the `PTNOTES_TOKEN` you set). From another device, use
`http://<host-ip>:9380`.

> **Note on port binding:** the server inside the container listens on
> `0.0.0.0:9380`; the left side of `9380:9380` is the **host** port. Publishing on
> `127.0.0.1:9380:9380` works for a browser on the Docker host (including WSL's
> localhost forwarding) but is intentionally unreachable from other machines. To
> limit direct access to the host while still serving other devices, put an HTTPS
> reverse proxy in front (see below) and bind the container to `127.0.0.1`.

### Or with `docker run`

```bash
docker run -d --name ptnotes \
  --restart unless-stopped \
  -p 9380:9380 \
  -v ptnotes-config:/data/config \
  -v ~/.ptnotes/notes:/data/notes \
  -e PTNOTES_TOKEN=your-secret-code \
  artharth/ptnotes-web:latest

docker logs ptnotes
```

### Full example & HTTPS with nginx

The repository contains the complete, production-oriented setup:

- [`docker/docker-compose.yml`](https://github.com/artharth77/ptnotes/blob/main/docker/docker-compose.yml) — `ptnotes` service plus an optional `proxy` profile with nginx, named config volume, notes bind mount and environment wiring.
- [`docker/nginx.conf`](https://github.com/artharth77/ptnotes/blob/main/docker/nginx.conf) — HTTPS reverse-proxy example (TLS termination, HTTP → HTTPS redirect, SSE buffering disabled for `/api/events`, 128 MB body cap, `X-Forwarded-Proto` forwarding).
- [`docker/gen-cert.sh`](https://github.com/artharth77/ptnotes/blob/main/docker/gen-cert.sh) — generates a self-signed certificate into `docker/certs/` (`fullchain.pem` + `privkey.pem`) for local/LAN HTTPS; replace it with a CA-issued certificate for production.

```bash
git clone https://github.com/artharth77/ptnotes
cd ptnotes/docker
./gen-cert.sh localhost 192.168.1.20    # your hostname / LAN IP(s)
docker compose --profile proxy up -d    # https://<host>:8443, http :8080 redirects
```

## Ports and volumes

| Port | Purpose |
|---|---|
| `9380/tcp` | PTNotes web UI + API (HTTP). Terminate TLS in front of it (nginx, Caddy, Traefik) for HTTPS. |

| Volume | Purpose |
|---|---|
| `/data/config` | App configuration and secrets: `ptnotes-settings.json`, `ai-provider.json`, `mcp-servers.json`, `bots.db`. Use a Docker named volume (default above) or a private bind path. |
| `/data/notes` | Project root — notes, kanban, planner, chat history, schedule databases. Bind-mount your own directory so files stay accessible on the host. |

On first start the container creates missing mount directories and fixes their
ownership to the container's `node` user (uid 1000). On WSL/Linux, running
`mkdir -p ~/.ptnotes/notes` before the first start also creates the parent folder as
your host user.

## Configuration

Environment variables (CLI flags override env if you override `command`):

| Variable | Default in image | Description |
|---|---|---|
| `PTNOTES_HOST` | `0.0.0.0` | Listen address. |
| `PTNOTES_PORT` | `9380` | Listen port. |
| `PTNOTES_DATA_PATH` | `/data/config` | Config/state directory. |
| `PTNOTES_DOC_PATH` | `/data/notes` | Projects root directory. |
| `PTNOTES_TOKEN` | random | Fixed access code. When unset, a random code and access link are printed in the container logs. |
| `PTNOTES_NO_AUTH` | unset | `1`/`true` disables the access code (trusted networks only — never on the public internet). |

Publish the port as `9380:9380` to reach it from other devices on the host network, or
`127.0.0.1:9380:9380` to restrict direct access to the Docker host. Direct HTTP traffic
is unencrypted — put a TLS reverse proxy in front of it when accessing over an untrusted
network.

## HTTPS / reverse proxy

The image serves plain HTTP; terminate TLS with any reverse proxy and forward:
`Host`, `X-Forwarded-For`, `X-Forwarded-Proto` (set to `https`), disable response
buffering for `/api/events` (SSE), and allow at least 128 MB request bodies. The
session cookie automatically becomes `Secure` when `X-Forwarded-Proto: https`.

The repository includes a ready-to-use optional nginx setup in
[`docker/`](https://github.com/artharth77/ptnotes/tree/main/docker)
(`docker-compose.yml` with a `proxy` profile, `nginx.conf`, and `gen-cert.sh` for a
self-signed local certificate).

## Security notes

- Authentication is on by default (access code + `HttpOnly; SameSite=Strict` session
  cookie). Only disable it with `PTNOTES_NO_AUTH` on a trusted private network.
- `/data/config` contains plaintext API keys and tokens in files with restrictive
  permissions — keep its volume private and treat backups accordingly.
- Run behind HTTPS whenever the server is reachable beyond your own machine.

## Building from source

Building locally requires the full source tree, not just this image:

```bash
git clone https://github.com/artharth77/ptnotes
cd ptnotes
docker/build-docker.sh                          # linux/amd64 + linux/arm64, local tag
docker/build-docker.sh --tag 0.29.0 --latest    # tag both 0.29.0 and latest
docker/build-docker.sh --registry docker.io/yourname --tag 0.29.0 --latest --push
```

See [`docker/README.md`](https://github.com/artharth77/ptnotes/blob/main/docker/README.md)
for compose/nginx configuration, start/stop commands, and standalone usage.
