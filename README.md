# PTNotes

Write notes, track tasks, plan schedules, and chat with an AI assistant — all organized by project.

## Features

- **Projects** — each project is a folder on disk with its own notes, kanban board, schedules, and chat history. Create, rename, delete, and switch projects from the top bar.
- **Markdown notes** — TipTap WYSIWYG editor with markdown as the source of truth; auto-save ~800ms after edits. Notes are one `.md` file each, with create / rename / delete / refresh. New notes can be created from a built-in **template picker** (blank, meeting notes, daily journal, project brief, task list, sprint retro, bug report, PRD, onboarding checklist, brainstorm, SWOT, how-to guide, decision log, recipes, and more) — select a template and the note body is pre-filled with a ready-to-use structure.
- **Kanban boards** — a kanban board per project with columns and cards: drag & drop between columns, priorities, due dates (overdue highlighted), labels, story points, assignees, and custom key/value attributes. Add, rename, and delete columns (a board always keeps at least one).
- **Planner** — project schedules in a fourth **Planner** tab: hierarchical tasks with status, **multi-owner** (comma-separated names with a checkbox owner picker, editable on leaf tasks only), duration, plan/actual dates, %complete and notes in a grid editor, with a computed **Plan Indicator** color strip per row (green = done, yellow = within its plan window, red = past due) and per-schedule column visibility **and reordering** (View-columns dialog, with Reset). A **Gantt chart** view (status-bar toggle) adds a day-grid timeline with draggable leaf bars (edge handles resize, body drag moves — all day-snapped), day-cell click to set dates on date-less tasks, a right-click bar popup with **Clear Plan**, and a zoom slider. Toolbar extras: a segmented rollup-basis control (clock = time, dollar = cost: parents by date span or by the sum of their children), **Estimate %Completed** (projected overall % for a chosen date) and **Resources** (per-owner workload grid). Working-day math computes plan end dates from start + duration (skipping weekends and project holidays — configurable via the **Calendar** button), parents roll up their children's dates, duration, %complete, and status (with a manual-only **On Hold**), and actual dates are never computed. Full undo/redo (toolbar buttons or `⌘Z` / `⇧⌘Z`) in both views.
- **Planner Excel export** — the **Export to Excel** toolbar button opens an options modal (planner date, progress line — Progress only or Progress + plan projection — and an optional embedded **Gantt** in Day or Week mode), then writes a styled `.xlsx` through a native save dialog: title block with the schedule name, date range, and progress line; the visible columns in their current order; a depth-indented task tree with status color fills and `dd-MMM-yyyy` dates; **live %complete formulas** on parent rows (duration-weighted means over their children that recalculate in Excel); and, when enabled, a month/day or month/week timeline grid with shaded non-working days and plan bars.
- **Planner snapshots** — every schedule save automatically captures a file snapshot in `<project>/.data/snapshots/planner/` when the content actually changed, pruned grandfather-father-son style (one per minute for 10 min, per hour for 24 h, per day for a week, per week for a month; anything older than 30 days is purged). A **Snapshots** dialog (history icon on each schedule row, or the schedule context menu — which also offers **Duplicate**) lists them newest-first, lets you **tag** a snapshot to pin it against auto-pruning, preview its tasks, and **Restore** it — restoring first snapshots the current state, so a restore is always reversible.
- **Data (SQLite databases)** — per-project `.db` files managed from the **Data** tab: create/rename/delete databases, design tables (columns, types, primary key/auto-increment, unique, defaults) and edit/rebuild them, browse rows in a paged grid with search, per-column filters, sorting, resizable columns and horizontal scrolling, select rows (click / Cmd/Ctrl-click / Shift-click) and use the Add/Edit/Delete buttons beside the search box, right-click sidebar tables/views/forms/queries for quick actions, click **BLOB** cells to preview images, text, or a hex dump, create views, run one SQL statement at a time in the **SQL Console** with saved queries and paged results (`⌘/Ctrl+Enter` run, `⌘/Ctrl+S` save), and build **forms** with a visual grid-based designer (labels, inputs, text areas, checkboxes/switches, dropdowns, segment buttons, calendars, separators, frames and buttons), including static, Yes/No and dependent SQL option lists, then switch to **Use** for validated record entry, navigation actions and form-only Tab cycling. Before every schema change or writing SQL statement the database file is backed up automatically (newest 10 kept) — the **Backups** dialog lists them, creates manual backups, restores (capturing the current state first) and deletes them.
- **AI chat assistant** — collapsible right-side drawer with real-time streaming replies. Works with any OpenAI-compatible endpoint (OpenAI, OpenRouter, Groq, LM Studio, Ollama, …); base URL, API key, and model configured in-app. Click any image in a response to view it full-size with a fade-in lightbox (Escape or backdrop to close).
- **AI tools** — the assistant can create/update/read/delete/search notes, manage kanban cards (list, create, update, move, delete), read and update project schedules and calendars, search the web (DuckDuckGo, keyless), and read pages locally. Destructive actions (like note or card deletion) require your confirmation.
- **Browser toolset** — optional in-app MCP-powered browser control (Chrome / Edge; toggle in **Settings → Toolsets**). The assistant can navigate pages, click, type, take screenshots, and evaluate JavaScript. Headful by default; headless requires your confirmation. Chat-only (never in modules).
- **Skills** — teach the assistant reusable instructions: named markdown documents (global or per-project) listed in its system prompt and loaded on demand via the `read_skill` tool, with per-skill enable/disable toggles. Managed from **Settings → Skills**.
- **File attachments** — drag & drop files into the chat; supported files (any text file, PDFs, Excel workbooks, or Word documents, detected by content) are copied locally to the project and can be reused via `#` mentions. The assistant reads them locally with the `read_file` tool — including files in subfolders, page by page for long files, and Word documents as markdown-style content.
- **Files & PDF tools** — a per-project **Files** explorer (folder tree, file list, drag & drop import, image/markdown/PDF viewers). PDFs get extra tools: **Manage Pages** shows page thumbnails with drag reorder, per-page rotation and delete — saving always writes a **new** `name (pages).pdf` — and **Merge PDFs** combines the selected PDFs in a drag-ordered dialog into a new file. Original files are never modified.
- **Chat mentions** — type `@` to insert a note, `!` to insert a kanban card, `#` to attach a project file (drill into folders while the picker is open); the AI can link to your notes and kanban cards with clickable `[name](note:name)` / `[name](kanban:name)` links.
- **Slash commands** — type `/` in the chat to open a command + skill picker: `/new` starts a new chat, `/models` opens AI settings, and any **enabled skill** becomes a command (`/skillname my prompt`) that the assistant loads via `read_skill` and applies. **Tab** autocompletes the command, **Enter** runs it.
- **Chat history** — each session is auto-saved to a JSON file; **New Chat** archives the current thread and a history picker lets you reopen, rename, or delete old sessions.
- **Background modules** — the assistant can launch long-running background subagents that plan steps and generate work autonomously. Specialized modules produce deliverables (PPTX/PowerPoint, Word/DOCX, Infographic) and a general-purpose **Subagent (long-run)** handles open-ended research/analysis tasks. The right-side drawer's **Module** button (🧩, top bar) shows live status and per-step progress; click the 💬 button on any run to open a read-only overlay of the module's full conversation (its system prompt, tool calls, and reasoning). The AI decides when to delegate (or you can ask it to "run the subagent"), can start several modules in parallel, tell each what result to return, and `wait_modules` blocks until they all finish and reports their results back. Just ask e.g. _"make a PowerPoint about…"_, _"write a Word document about…"_, _"make an infographic about…"_, or _"do a deep research pass…"_ to start one.
- **Bots group chat** — create bot identities (name, role, persona, optional per-bot AI profile/model override) in **Settings → Bots**, then assemble multi-bot **group chats** in the right-side drawer's **Bots** button. An untagged message goes to the group **leader**, `@bot-id` addresses a specific bot, and bots can tag each other to hand over work — with built-in loop protection (a tagged bot answers without tagging back; one explicit relay chain per message). Bot chat turns are tool-free; real work runs as a **background task** per bot (one at a time, further tasks queue with an ack) via a hidden module that can spawn other modules, and the bot posts the result back in the chat — progress lives in the **Tasks** panel of the group view. Long chats are auto-summarized by the leader (full log stays visible), and each bot builds a **per-project memory** you can review and prune in Settings. History is stored in embedded SQLite — nothing to install.
- **Scheduled jobs** — a **Schedule Jobs** overlay (alarm button in the left tab strip) lets you define per-project background AI jobs: pick days of week and a time pattern (hourly / every 30 or 10 minutes within an hour range / specific times), choose how it fires (fresh-time check within ±2 minutes, or a pre-computed next execute time), write a prompt, and optionally set a preferred response language. A background scheduler checks due jobs every minute and runs them through your configured AI provider with full module tooling — results arrive as stacked notifications at the bottom-right (nothing shown if the AI answers `**NO RESPONSE**`), with the taskbar/dock icon flashing while the window is unfocused. Job history and traces are kept per project for 30 days and purged automatically.
- **Reasoning models** — `<think>` reasoning blocks (e.g. DeepSeek-R1) render in a separate collapsed-by-default bubble; a **Stop** button interrupts a running reply.
- **Missing projects** — projects whose folders were deleted externally still appear in the list (marked in red) and can be recreated in place.
- **Command Palette** (⌘K / Ctrl+K) — global fuzzy action launcher: switch tabs, open every settings pane, create notes/chats, toggle the sidebar, or instantly switch the color theme. Navigate with arrow keys, press Enter to run, Esc to close. Actions are grouped by category (View, Create, Project, Settings, Appearance) for fast scanning.
- **Appearance / Theme system** — a dedicated **Appearance** tab in Settings with three color-scheme modes: **Light** (always bright), **Dark** (always night-friendly), and **System** (follows the OS's `prefers-color-scheme`). A dedicated theme button in the top bar lets you cycle modes with a single click. Everything colors through CSS custom properties, so switching is instant and flicker-free.
- **Settings** — a category-based **Settings** dialog covers storage, appearance, AI provider (with an editable model combobox fed by `GET /models`), modules, toolsets, skills, bots, and an **About** pane. See [Settings](#settings).

## Tech stack

- Electron + electron-vite + React 19 + TypeScript
- TipTap v3 for the WYSIWYG markdown editor
- `openai` SDK (OpenAI-compatible endpoints) for the AI chat and modules
- `@modelcontextprotocol/sdk` + `playwright-core` for in-process MCP browser toolset (Chrome/Edge)
- `pdfjs-dist` for extracting text from PDFs (chat files, modules) and rendering page thumbnails (Files ▸ Manage Pages)
- `pdf-lib` for PDF page rebuild/merge (Files ▸ Manage Pages / Merge PDFs)
- `pptxgenjs` for generating PowerPoint deliverables (modules)
- `docx` for generating Word document deliverables (modules)
- `jszip` + cheerio for reading Word documents locally (chat `read_file`)
- `exceljs` for the styled Planner **Export to Excel** (with embedded Gantt)
- Chart.js + `@napi-rs/canvas` for in-process chart rendering (modules)
- Mermaid + `isomorphic-mermaid` for in-process diagram rendering (modules)
- `@antv/infographic` for in-process infographic rendering (modules)
- `@resvg/resvg-js` for PNG rasterization (charts, diagrams & infographics)
- `@mdi/js` for app's renderer UI icons
- `lucide-static` icon catalog for slide icons (modules)
- `react-markdown` + `remark-gfm` + `remark-breaks` for rendering chat responses
- cheerio for local page reading
- zustand for state management
- electron-builder for packaging
- Plain CSS, no UI framework

## Storage

Data lives under `~/Documents/PTNotes/`:

```
~/Documents/PTNotes/
├── .skills/             (global skills, shared by all projects)
└── <ProjectName>/
    ├── notes/*.md          (one file per note)
    ├── kanban/board.json   (kanban board: columns + cards)
    ├── files/*             (attachments dropped into the chat, module outputs)
    ├── planner/            (project schedules + calendar)
    │   ├── <slug>.json     (one file per schedule)
    │   └── calendar.json   (shared working-day calendar)
    ├── database/           (project SQLite databases: <name>.db)
    │   └── .backups/<name>/ (automatic/manual backups, newest 10 kept)
    └── .data/              (app-internal data: chat history, module run state, project skills)
        ├── modules/*.json      (module run state + prompts)
        ├── modules/*.chat.json (per-run module conversation transcript)
        ├── skills/*/SKILL.md   (project skills)
        ├── snapshots/planner/<scheduleId>/ (per-schedule file snapshots)
        └── chat/*.json         (one file per chat session)
```

On startup, legacy per-project `chat/` and `modules/` folders are automatically migrated into `<project>/.data/`.

The folder on disk is the source of truth, and the project root is configurable via **Settings → Storage** (changing it moves all data). App AI configuration (base URL, API key, model) is stored in Electron's `userData/ai-provider.json`, restricted to the owner's read/write and never bundled into the renderer.

## Settings

The **Settings** page (⚙ icon in the top bar) is organized by category:

- **Storage** — shows the current project root and lets you change where all project data lives (with confirmation). Every project folder, notes, kanban boards, chats, and the project registry are moved to the new location.
- **Appearance** — three color-scheme modes: **Light** (always bright), **Dark** (always night-friendly), **System** (follows the OS). Switching is instant (CSS custom properties, no flicker). A top-bar theme button cycles the same modes with one click.
- **AI Settings** — connects the assistant to any OpenAI-compatible provider: base URL, API key, and model (editable combobox of available models), plus an optional **PDF upload** toggle for sending PDFs as raw file attachments.
- **Modules** — lists the installed background modules and their enable/disable toggles. Disabling a module hides it from the AI assistant and prevents it from being started; the toggles apply immediately.
- **Toolsets** — lists built-in toolsets (Browser, Database) plus configured external MCP servers with enable/disable toggles. Each enabled toolset adds tools to every chat turn — more tokens and higher chance of wrong tool selection. Enabled toolsets are shared with chat and module subagents; the Database tools inspect project SQLite databases, run read-only queries, and execute SQL writes only after confirmation (with automatic backup).
- **MCP Server** — exposes PTNotes projects, notes, kanban cards, planner schedules and project databases to external MCP clients (Claude Desktop, Cursor, …) over a Streamable HTTP endpoint. Disabled and loopback-only by default; when enabled it shows the URL and a bearer token plus a copy-ready client config snippet, with **per-category toggles** (Notes / Kanban / Planner / Database — Database is off by default) controlling which tools are offered. An explicit **Allow network access** option can bind to `0.0.0.0` and accept any `Host` header for trusted-network clients; the UI detects non-internal IPv4 addresses, lets you select the endpoint used in the client configuration, and warns that traffic is unencrypted and must not be exposed to the internet. Every tool requires an explicit project name (`list_projects` lists them), so clients never touch the wrong project.
- **Skills** — lists global and project skills (name, description) with a per-skill enable/disable toggle; disabled skills are excluded from the assistant. A `⋮` context menu offers **Edit**, **Move to Global/Project skills**, or **Delete** (with confirmation); create/edit happens in a modal (scope, name, description, markdown content). Changes apply immediately.
- **Bots** — the global bot library: create/edit/delete bots (name, role, persona / standing instructions, AI profile + optional model override) and review each bot's **memory** for the current project (forget individual entries). Bots are app-wide; memories are per project.
- **About** — read-only pane showing the app icon, name, version, description + tech stack, and the Electron / Chromium / Node.js runtime versions.

## Web UI

The same app also runs **headless** — no window, served to any browser. Start it from the terminal:

```bash
ptnotes web                                # http://127.0.0.1:9380
ptnotes web --host 0.0.0.0 --port 9380     # also reachable from other devices
```

- **Signed in by default** — the terminal prints an access link (`http://127.0.0.1:9380/?t=…`); opening it sets an `HttpOnly` session cookie, while anyone else who reaches the server gets a login form asking for the code. `--token <code>` picks your own code, `--no-auth` switches authentication off (trusted networks only).
- **Options** — `--data-path <dir>` (where app config and state live) and `--doc-path <dir>` (the project root folder — created if missing and stored as Settings ▸ Storage). `ptnotes --help` prints them all.
- **The whole app** — notes, kanban, planner + Gantt, streaming chat, bots, modules, scheduled jobs, skills, the built-in MCP server and the Browser toolset all keep running in the background process; the browser talks to it over a local HTTP + Server-Sent-Events API.
- **A few things are browser-shaped** — "Show in Folder" becomes **Download** (files only — a folder has no download, so that button and menu item are disabled for folders), "open with system app" opens a new tab for images/PDF/text and downloads anything the browser can't display (under the file's real name), the project root setting is a text field instead of a folder picker, and image picking uses the browser's file chooser. Right-click never opens the browser's own context menu (only PTNotes' menus appear, as on the desktop). The splash screen, application menu, taskbar flash and the PDF preview's `Esc` shortcut are desktop-only.
- Avoid running the desktop app and a web instance against the same `--data-path` at the same time (settings are plain JSON, last write wins).

### Docker

The same web mode runs as a standalone Node server image (`node:24-slim`, no Electron, no Chromium), for a separate server or NAS. Docker files live in `docker/`; see [docker/README.md](docker/README.md) for configuration, HTTPS and start/stop commands.

**Build the image** (from the repo root):

```bash
docker build -t artharth/ptnotes-web:latest .          # current architecture
docker compose -f docker/docker-compose.yml up -d --build   # build + start via compose

# Both linux/amd64 and linux/arm64, loaded locally (default tag: local):
docker/build-docker.sh
#    → artharth/ptnotes-web:local-amd64 / local-arm64 (and :local for this machine's arch)

# Tag selection: --latest → :latest; --tag 0.29.0 → :0.29.0;
# both → both tags.
docker/build-docker.sh --tag 0.29.0 --latest

# Multi-arch manifest pushed to a registry (pushes every selected tag):
docker/build-docker.sh --registry ghcr.io/you --latest --push
docker/build-docker.sh --registry ghcr.io/you --tag 0.29.0 --latest --push
```

`build-docker.sh` requires a running Docker daemon and buildx (`--no-cache` is supported). Building locally needs the full source tree; once an image is pushed, a server only needs the `docker/` folder: compose defaults to `artharth/ptnotes-web:latest` (`PTNOTES_IMAGE` overrides it), so `docker compose up -d` runs without `--build`.

**Run it** (details in [docker/README.md](docker/README.md)):

```bash
docker compose -f docker/docker-compose.yml up -d                          # http://127.0.0.1:9380
docker compose -f docker/docker-compose.yml --profile proxy up -d          # + nginx HTTPS :8443
docker compose -f docker/docker-compose.yml logs ptnotes                   # access link/token
docker compose -f docker/docker-compose.yml down                           # stop
```

`PTNOTES_TOKEN`, `PTNOTES_NOTES_DIR`, `PTNOTES_BIND`, `PTNOTES_HOST_PORT`, `PTNOTES_HTTP_PORT`, `PTNOTES_HTTPS_PORT` and `PTNOTES_NO_AUTH` configure the compose stack; `docker/gen-cert.sh` makes a self-signed HTTPS certificate. The server itself reads `PTNOTES_HOST`, `PTNOTES_PORT`, `PTNOTES_DATA_PATH`, `PTNOTES_DOC_PATH`, `PTNOTES_TOKEN` and `PTNOTES_NO_AUTH` (CLI flags take precedence), with `/data/config` and `/data/notes` as the container defaults. Docker and the desktop app share one web-server implementation: `PTNotes web …` forks the same Node server entry inside Electron's utility process.

## Screenshots

_Note with AI chat (light / dark theme)_
![AI chat](assets/black_white.png)

_Kanban board_
![Kanban](assets/kanban.png)

_Planner — grid view_
![Planner grid](assets/planner_grid.png)

_Planner — Gantt view_
![Planner Gantt](assets/planner_gantt.png)

_Bots group chat_
![Bots group chat](assets/bots_group_chat.png)

_Raw AI trace viewer_
![AI trace](assets/ai_trace.png)

_Module run history_
![Module run history](assets/module_subagent.png)

## Commands

- `npm run dev` — development with HMR
- `npm run dev:web` — development with HMR against the headless web server (`-- --port 9400` to change it)
- `npm run start:web` — run the production build as the headless web server
- `npm run test` — service / AI tools / chat / markdown / planner / kanban / bots / web-transport tests
- `npm run typecheck` — TypeScript checks (main + renderer)
- `npm run lint` — ESLint
- `npm run build` — typecheck + electron-vite production build

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

> **Note:** since Electron 42, the Electron binary is not downloaded during `npm install` — it is fetched lazily the first time Electron runs in a clone. On a fresh clone (or after an Electron version bump), if electron-vite fails with `Error: Electron uninstall`, run `npx install-electron` once to trigger the download, then `npm run dev` again.

### Build

```bash
# For windows
$ npm run build:win

# For macOS (arm64: DMG + zip)
$ npm run build:mac

# For Linux
$ npm run build:linux
```

Packaged artifacts are written to `dist/` (e.g. `dist/ptnotes-0.16.0.dmg`).

> **Note:** PTNotes runs on Electron 44, which requires **macOS 13 (Ventura) or later** — macOS 12 (Monterey) is no longer supported. Windows and Linux requirements are unchanged.
