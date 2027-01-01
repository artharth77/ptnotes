# PTNotes Architecture Reference

Companion to `AGENTS.md`. This document holds the full technical design. `AGENTS.md` keeps
the always-needed rules (project, stack, commands, security invariants, conventions) and
points here for details. Read this file **on demand** when a task touches architecture,
on-disk layout, IPC, AI/chat features, module rendering, or the UI.

## Table of contents

Read the section(s) relevant to your task rather than the whole file when possible:

| Section                                                                 | Read when touching                                                                                                 |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [Decisions (locked in)](#decisions-locked-in)                           | Any feature work — product decisions that must not be reverted                                                     |
| [On-disk layout](#on-disk-layout)                                       | Filesystem paths, `.data/`, project root, storage/config files                                                     |
| [Architecture](#architecture)                                           | Finding where code lives (main/preload/renderer/shared)                                                            |
| [Security invariants (do not break)](#security-invariants-do-not-break) | **Always read** — hard constraints (renderer isolation, render workers)                                            |
| [UI layout](#ui-layout)                                                 | Editor, toolbar, format helper, find & replace, top bar                                                            |
| [IPC surface (window.ptnotes)](#ipc-surface-windowptnotes)              | Preload/renderer ↔ main IPC handler shapes                                                                         |
| [AI chat feature](#ai-chat-feature)                                     | Chat session, tools, module orchestration, trace, PDF, chat UI, settings                                           |
| [Bots group chat](#bots-group-chat)                                     | Bot identities, group chats, routing rules, background tasks, memories                                             |
| [Scheduled jobs](#scheduled-jobs)                                       | Per-project + global scheduled AI jobs, minute-tick scheduler, job notifications                                   |
| [Built-in MCP server](#built-in-mcp-server)                             | External MCP clients, loopback HTTP host, exposed tool set, token, settings pane                                   |
| [Web UI mode](#web-ui-mode)                                             | `ptnotes web` headless server (Node entry or Electron-forked), HTTP/SSE transport, auth, Docker, web-only branches |
| [Notes & caveats](#notes--caveats)                                      | Behavioral constraints (tool scoping, mention semantics)                                                           |

---

## Project

PTNotes is a desktop app (Electron) for markdown notes, kanban task boards, an AI chat assistant, and multi-bot group chats, organized by **project** — each project is a folder on disk.

## Stack

- Electron 44 + electron-vite 5 + Vite 7
- React 19 + TypeScript
- TipTap v3 (`@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/markdown` for markdown in/out)
- zustand (app state)
- `openai` npm SDK with `baseURL` override (works with OpenAI, OpenRouter, Groq, LM Studio, Ollama, etc.)
- `node:sqlite` (built into Electron's Node 22 — zero-dependency SQLite storage for the bots system)
- `@modelcontextprotocol/sdk` (v1.30) — in-process MCP server + client over `InMemoryTransport` for the browser toolset, `StdioClientTransport` / `StreamableHTTPClientTransport` for user-configured external MCP servers (client side), and a built-in `StreamableHTTPServerTransport` server exposing PTNotes' project tools to external clients over loopback (server side)
- `playwright-core` (drives installed Chrome/Edge; no bundled Chromium)
- `zod` (v4, peer dep of MCP SDK; input-schema validation for registered tools)
- cheerio (local HTML → text parsing for `web_fetch`)
- `isomorphic-mermaid` (mermaid v11 + jsdom/svgdom/dompurify DOM shim) for in-process module diagram rendering (flowchart/sequence/state/ER/pie/gantt DSL → SVG)
- `@antv/infographic` (SSR entry via `linkedom`) for in-process module infographic rendering (DSL/JSON design → SVG, ~276 built-in templates)
- `docx` (pure-JS OOXML builder) for in-process module Word-document rendering (JSON block design → .docx)
- Plain CSS (no UI framework), `react-markdown` + `remark-gfm` + `remark-breaks` for chat rendering
- electron-builder for packaging (optional)

## Commands

```bash
npm run dev          # development with HMR
npm run test         # service / AI tools / chat session / markdown tests (tsx scripts/)
npm run typecheck    # tsc --noEmit (node + web)
npm run lint         # eslint --cache .
npm run format       # prettier --write .
npm run build        # typecheck + electron-vite build
npm run build:win    # electron-vite build + electron-builder --win
npm run build:mac    # electron-vite build + electron-builder --mac (DMG + zip)
npm run build:linux  # electron-vite build + electron-builder --linux
```

Run `npm run typecheck` and `npm run lint` after any change.

## Decisions (locked in)

| Area                | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interface           | Desktop GUI (Electron)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Editor              | WYSIWYG rich text (TipTap) with markdown as source of truth                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Kanban storage      | JSON board file (`kanban/board.json`: columns + flat `cards[]`, array order = card order)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Stack               | Electron + electron-vite + React 19 + TypeScript                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Project selector    | Top bar: current project name dropdown + New Project button                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Project registry    | Persistent known-project list so folders deleted externally still show (missing paths marked red)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Chat placement      | Collapsible right-side drawer, shared with the **Bots** and **Module** panels (top-bar toggles + ⌘⇧C/⌘⇧G/⌘⇧M, one view at a time)                                                                                                                                                                                                                                                                                                                                                                                                     |
| Bots                | Global bot identities (userData SQLite) + per-project group chats/messages/memories/task queue (project SQLite); leader-centric routing with relay budget + turn cap; tool-less chat turns, background work via hidden `bot-task` runs; SQLite via the `node:sqlite` builtin (no install, no dependency)                                                                                                                                                                                                                              |
| AI streaming        | Yes (real-time)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Settings dialog     | Two-panel dialog: **Storage** (project root path) + **Appearance** (Light/Dark/System color-scheme modes) + **AI Settings** (profile set: active selector, per-profile base URL/API key/model with endpoint presets, global PDF toggle) + Modules + Toolsets + MCP Server + Skills + Bots + About                                                                                                                                                                                                                                     |
| Project root        | Configurable via settings; default `~/Documents/PTNotes`; changing it moves all data + registry to the new location after confirmation                                                                                                                                                                                                                                                                                                                                                                                                |
| Chat history        | Persisted per session as JSON files under `<project>/.data/chat/`; auto-saved per message; New Chat archives current thread; history picker can view/reopen old sessions                                                                                                                                                                                                                                                                                                                                                              |
| Chat titles         | Hybrid: local heuristic from first message immediately, refined by a background AI completion; manual rename supported; history popup shows title + message count                                                                                                                                                                                                                                                                                                                                                                     |
| Chat note mention   | `@` opens note list → inserts `note:<notename>` → AI calls `read_note`                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Chat kanban mention | `!` opens kanban cards → inserts `kanban:<card title>` (filterable by title)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Chat file mention   | `#` opens a project file/folder picker (`files:listEntries` → one level of `<project>/files/<subpath>`; folders shown with a folder icon) → typing `/` while a folder is highlighted (or selecting a folder) drills into it, showing its entries (path segments with spaces are quoted in the input, `#"my folder"/`) → inserts `file:<relative/path>` → AI calls `read_file` (content-based: pdfjs-dist for PDFs, jszip+cheerio for .docx, exceljs for .xlsx/.xlsm, raw text for any text file; `read_file` accepts subfolder paths) |

| Chat file drop | Multi-file drag & drop into the chat: every supported file is copied silently to `<project>/files/` (no popup) and referenced via `#` mentions; support is **content-based** (any text file plus PDFs, Word .docx and Excel workbooks, detected by content not extension) — other binary files are rejected; if none are added, an alert is shown |
| Files & PDF tools | Per-project `<project>/files` explorer (tree + list, CRUD, drag & drop import, viewers). PDF extras: **Manage Pages** (lazy pdf.js thumbnails, drag reorder, per-page 90° rotate, delete → saves a NEW `name (pages).pdf` via pdf-lib) and **Merge PDFs** (drag-ordered dialog → new merged file, default name `merged.pdf`); originals are never modified |
| Chat response rendering | Markdown via `react-markdown` + `remark-gfm` + `remark-breaks` (raw HTML escaped → XSS-safe) |
| Web search | DuckDuckGo only (free, no API key) |
| Page reading | Local cheerio parsing (private, no third-party service) |

## On-disk layout

```
~/Documents/PTNotes/
├── .skills/             (global skills: `<skill>/SKILL.md` with OpenAI skill-guide front-matter (`name:` + `description:`), shared by all projects)
└── <ProjectName>/
    ├── notes/*.md          (one file per note)
    ├── kanban/board.json   (kanban board: columns + flat cards array)
    ├── files/*.{pdf,md,txt,json,log,yaml,yml} (attachments copied on chat drop) + module deliverables (.pptx, .svg/.png, .docx)
    ├── planner/            (project schedules + calendar)
    │   ├── <slug>.json     (one file per schedule: id, name, timestamps, nested task tree)
    │   └── calendar.json   (shared working-day calendar: weekStart/weekEnd + holidays)
    ├── database/           (project SQLite databases: <slug>.db; opened per call, DELETE journal)
    │   └── .backups/<slug>/  (automatic/manual file backups: <UTC stamp>-<label>.db, newest 10 kept)
    └── .data/              (app-internal data; dot-prefixed so it stays out of the # file picker)
        ├── modules/*.json        (module run state + prompts)
        ├── modules/*.chat.json   (per-run subagent transcript, read-only history overlay)
        ├── modules/*.trace.jsonl (per-run raw AI trace, JSONL: header record first, then one record per line; append-only)
        ├── modules/temp/*.{png,svg,json}  (temp module/shared-tool output; deleted once the deck is built)
        ├── skills/*/SKILL.md (project skills — same OpenAI skill-guide layout (`<skill>/SKILL.md` with `name:` + `description:` front-matter) as global skills, scoped to one project)
        ├── chat/*.json         (one file per chat session: messages + timestamps)
        ├── chat/*.trace.jsonl  (one raw AI trace per chat session, JSONL: header record first, then one record per line; append-only)
        ├── snapshots/planner/<scheduleId>/  (per-schedule file snapshots: `<YYYYMMDDTHHMMSSmmmZ-<hash16>>.json` + `tags.json`)
        └── bots/               (bots group chat, SQLite via the `node:sqlite` builtin)
            ├── groupchat.db       (tables: group_chats, group_messages, bot_memories, bot_task_queue; opened per call, DELETE journal)
            └── <groupId>.trace.jsonl (per-group raw AI trace, JSONL like chat traces)
        └── jobs/               (scheduled jobs, SQLite via the `node:sqlite` builtin)
            ├── jobs.db             (tables: jobs, job_runs; opened per call, DELETE journal)
            └── traces/<runId>.trace.jsonl (per-run raw AI trace, JSONL like chat traces)
```

- The **global bot library** lives in Electron `userData/bots.db` (SQLite, WAL; table `bots`) — bots are app-wide identities; their memories are scoped per project (rows in the project's `bot_memories` table). It is the only SQLite handle the app keeps open for its whole lifetime; it sits outside any project folder, so it is never cloud-synced.

- On startup (and after `changeRootDir`), legacy per-project `chat/` and `modules/`
  folders found at the project root are migrated into `<project>/.data/` automatically
  (whole-folder `rename` when the target is free, recursive merge — keeping both files
  on collision with a `-2` suffix — otherwise). The migration is idempotent.

- App AI config stored in Electron `userData/ai-provider.json`, `chmod 600`, never in the renderer bundle. Shape: `{ version, profiles: [{id,name,baseUrl,apiKey,model}], activeProfileId, uploadPdfEnabled }` — a set of named profiles plus the active one and a global PDF toggle. Legacy flat configs migrate into a single "Profile 1".
- App settings (project root path + `disabledModules` module toggles + `disabledToolsets` toolset toggles + `browserHeadless` preference + `mcpServer` built-in-server config) stored in Electron `userData/ptnotes-settings.json`, `chmod 600`.
- External MCP server registry stored in Electron `userData/mcp-servers.json`, `chmod 600`: an array of `McpServerConfig { id, name, transport: 'stdio' | 'http', command?, args?, env?, url?, headers?, enabled }`. The API-key-free config never enters the renderer bundle beyond what the Settings pane reads/writes.
- Creating a project initializes folder + `kanban/board.json` (default columns) + `welcome.md`.
- `.ptnotes-projects.json` in the root dir is the persistent project registry so externally-deleted folders still show (missing paths flagged `pathExists: false`).

## Architecture

````
src/
├── main/                # Electron main process — ALL filesystem + network access
│   ├── index.ts         # CLI mode branch + initCore() (shared core) + desktop window/splash/menu or web server
│   ├── platform.ts      # PlatformServices (dialogs/reveal/open) + AsyncLocalStorage client-action sink
│   ├── platformDesktop.ts # desktop impl (dialog parenting to the focused window); webPlatform lives in platform.ts
│   ├── rpc/
│   │   ├── registry.ts  # RpcRegistry singleton + InvokeCtx { send, platform } — one registry for both transports
│   │   ├── ipcAdapter.ts # desktop: binds every channel to ipcMain (one handle/on per channel)
│   │   ├── bus.ts       # broadcast(channel, payload) → all windows (desktop) / all SSE clients (web)
│   │   ├── blobs.ts     # in-memory one-shot download blobs (10-min TTL) for Excel/diagram exports
│   │   └── httpServer.ts # `ptnotes web` node:http server: auth gate, /api/invoke, /api/events, /api/blob, /api/file, static SPA (+ dev proxy)
│   ├── server/index.ts  # plain-Node web server entry (Docker + forked by Electron `web`)
│   ├── core.ts          # Electron-free initCore() shared by both hosts
│   └── host/            # Host abstraction: paths + worker spawning (electronHost / nodeHost)
│   ├── settings.ts      # SettingsStore (userData/ptnotes-settings.json → project root)
│   ├── service/
│   │   └── PTNotesService.ts   # all fs operations (projects/notes/kanban/chats/skills) + changeRootDir
│   ├── ipc/             # ipcMain.handle registrations
│   │   ├── projects.ts
│   │   ├── notes.ts
│   │   ├── kanban.ts   # kanban:load + granular card/comment/column mutators (each a locked read-modify-write, atomic tmp+rename)
│   │   ├── planner.ts  # planner:list/read/save/create/rename/delete/getCalendar/saveCalendar/set-edit-active/undo-redo
│   │   ├── snapshots.ts # snapshots:list/read/restore/setTag/delete (planner schedule file history)
│   │   ├── chat.ts      # chat history persistence (list/read/write/delete/rename)
│   │   ├── ai.ts        # chat session registry + ai:generateTitle (chat titles)
│   │   ├── bots.ts      # bots:* (bot library, group chats, send/stop, ask response, task list/clear, memories, group trace)
│   │   ├── files.ts     # files:* attach/extract/list/reveal + pdf:upload + pdf:info/renderPage/rebuild/merge (page manager + merge)
│   │   ├── skills.ts    # skills:list/read/save/delete (global + project)
│   │   └── settings.ts  # settings:get / settings:chooseRoot / settings:changeRoot
│   └── ai/
│       ├── client.ts    # OpenAI-compatible client (streaming)
│       ├── tools.ts     # tool JSON schemas + executors (bind to PTNotesService)
│       ├── chatSession.ts   # conversation state + tool-call loop (static system prompt + skills index; active note/schedule sent as user-message context suffix)
│       ├── config.ts    # ai-provider.json load/save (profile set + legacy migration) + loadResolved (per-bot profile/model override)
│       ├── reader.ts     # readFileAsText + detectFileKind: content-based (pdfjs-dist for PDFs, exceljs for .xlsx/.xlsm, raw text for any text file) + MAX_PDF_CHARS truncation
│       └── search/
│           ├── duckduckgo.ts  # web_search (no key)
│           └── webFetch.ts    # cheerio page extraction
│   ├── pdf/
│   │   ├── ops.ts              # pdf-lib page ops (pure buffers): pdfPageCount + rebuildPdfPages (reorder/delete/rotate) + mergePdfs
│   │   ├── pdfRenderCore.ts    # pdf.js legacy + @napi-rs/canvas page renderer (open/render/close doc handles → JPEG thumbnails)
│   │   ├── pdfRenderer.ts      # host: isolates rendering in an Electron utilityProcess (crashes contained; plain-Node fallback) + doc cache (2 docs)
│   │   └── pdf-render-worker.ts # utility-process entry (open/renderPage/close protocol)
│   └── bots/
│       ├── db.ts          # BotsStore: SQLite via node:sqlite — global bots.db + per-project groupchat.db (groups/messages/memories/task queue) + per-group trace JSONL
│       ├── orchestrator.ts # GroupChatManager: per-group serialized turn queue, routing rules, non-streamed bot turns, assign→task handling, single-flight queue, summarization + memory extraction
│       └── botTask.ts     # hidden internal `bot-task` module (base tools + start_module/wait_modules) that powers bot background runs
│   └── jobs/
│       ├── db.ts          # JobsStore: per-project jobs.db via node:sqlite (jobs + run history) + per-run trace JSONL append/read
│       ├── runner.ts      # ScheduleJobRunner: non-streamed agentic loop with start_module/wait_modules tools, project-context system prompt, NO RESPONSE handling
│       └── scheduler.ts   # JobScheduler: minute-tick timer (aligned to :00s) that checks every project's enabled jobs, launches due runs, purges >30-day history
│   └── modules/
│       ├── registry.ts   # module registry (extensible)
│       ├── runs.ts       # ModuleRunManager: start/list/stop + event broadcast + readChat/readTrace (live in-memory or persisted .chat.json/.trace.jsonl) + waitForRuns (multi-module waiting for the main chat)
│       ├── runner.ts     # subagent loop; persists a read-only transcript + raw AI trace to <project>/.data/modules/<runId>.chat.json and .trace.jsonl each turn (removed on run delete/retry); submit_result tool for expectResult runs; injects the enabled-skills index into the module system prompt and offers read_skill (with optional file param for sibling files, create_skill/delete_skill excluded)
│       ├── tool.ts       # start_module tool (with expect result spec) + wait_modules tool (main chat → module run)
│       ├── subagent/     # general-purpose long-run agent (base tools only, no output file; maxIterations 60)
│       ├── pptx/         # PowerPoint module (design schema → buildPptx)
│       ├── infographic/  # standalone infographic module (design schema → create_infographic_file; reuses the shared tool-pack)
│       ├── docx/         # Word document module (design schema → buildDocx; reuses the shared tool-pack)
│       ├── xlsx/         # Excel module (create_xlsx_file, edit_xlsx_file, read_values, read_styles, list_sheets)
│       └── shared/
│           ├── chart.ts          # Chart.js design validation + in-process renderChartPng (@napi-rs/canvas)
│           ├── chart-render-worker.ts  # utility-process entry (forks under Electron)
│           ├── chartRenderer.ts  # isolates rendering in an Electron utilityProcess (native crashes contained; plain-Node fallback)
│           ├── createChartTools.ts  # chart_preview + render_chart tools
│           ├── mermaid.ts        # mermaid DSL validation + renderMermaidSvg + svgToPng via @resvg (DOM shim; no headless browser)
│           ├── diagram-render-worker.ts # utility-process entry (forks under Electron)
│           ├── diagramRenderer.ts # isolates mermaid+DOM rendering in an Electron utilityProcess (failures contained; plain-Node fallback)
│           ├── createDiagramTools.ts # diagram_preview + render_diagram tools
│           ├── infographic.ts    # @antv/infographic DSL/JSON validation + renderInfographicSvg + svgToPng via @resvg (linkedom SSR; no network)
│           ├── infographic-render-worker.ts # utility-process entry (forks under Electron)
│           ├── infographicRenderer.ts # isolates infographic SSR+DOM rendering in an Electron utilityProcess (failures contained; plain-Node fallback)
│           └── createInfographicTools.ts # list_infographic_templates + infographic_preview + render_infographic tools
├── preload/             # contextBridge: createApi(ipcTransport) → window.ptnotes (API shape lives in shared/api.ts)
├── renderer/            # React app
│   ├── src/
│   │   ├── App.tsx
│   │   ├── webBridge.ts  # web mode: createApi(httpTransport) over fetch + EventSource (installed only when no preload ran)
│   │   ├── uiMode.ts     # isWebUi() + reveal/export label/icon switching (desktop action → Download in web)
│   │   ├── store/useAppStore.ts    # zustand store (active project/note/tab, chat)
│   │   ├── components/
│   │   │   ├── TopBar.tsx           # project dropdown + New Project + Settings + chat toggle
│   │   │   ├── ProjectDropdown.tsx
│   │   │   ├── NoteList.tsx         # Notes tab
│   │   │   ├── KanbanPanel.tsx      # Kanban tab sidebar (columns + card rows, column/card context menus)
│   │   │   ├── KanbanBoard.tsx      # Kanban main view (horizontal columns, HTML5 drag & drop)
│   │   │   ├── KanbanCardModal.tsx  # unified create/edit card modal (two-step delete)
│   │   │   ├── PlannerPanel.tsx     # Planner tab (schedule list + create/rename/delete)
│   │   │   ├── PlannerEditor.tsx    # schedule grid editor (hierarchical tasks, rollups, autosave, undo/redo history) + view toggle
│   │   │   ├── GanttChart.tsx       # planner Gantt view (day-grid timeline, draggable bars, bar popup)
│   │   │   ├── CalendarModal.tsx    # project working-day calendar editor (week + holidays)
│   │   │   ├── MarkdownEditor.tsx   # TipTap WYSIWYG + markdown sync + auto-save
│   │   │   ├── mermaidNodeView.tsx  # mermaid ```code-block node view: Edit / Split / Preview modes, debounced live render via diagrams:render
│   │   │   ├── MarkdownContent.tsx  # react-markdown chat rendering + note:/skill: link handling
│   │   │   ├── ChatDrawer.tsx       # right drawer, streaming, mentions, history, titles
│   │   │   ├── GroupChatPanel.tsx   # bots group chat view (roster, badges, timestamps, @bot mentions, typing indicator, group modal/history)
│   │   │   ├── BotTasksPanel.tsx    # bot background tasks panel (Modules-panel layout filtered to bot-task runs)
│   │   │   ├── BotsSettingsPane.tsx # Settings ▸ Bots (bot library CRUD + per-project memory viewer)
│   │   │   ├── ScheduleJobsOverlay.tsx # Schedule Jobs overlay (vtab alarm button): job list + detail editor + toolbar (new/delete/enable/execute now)
│   │   │   ├── JobNotifications.tsx # bottom-right stack of job notifications (one block per run, ✕ close)
│   │   │   ├── ModuleHistoryOverlay.tsx # read-only transcript overlay for module runs (💬 button on ModuleCard)
│   │   │   └── SettingsDialog.tsx  # multi-panel Settings (Storage + Appearance + AI + Modules + Toolsets + Skills + Bots + About)
│   └── ...
└── shared/
    ├── api.ts           # createApi(transport) — the ONE definition of window.ptnotes (IPC and HTTP transports)
    ├── cliArgs.ts       # PURE CLI parsing (`web` subcommand + flags + usage) shared by main + tests
    ├── rpcCodec.ts      # Uint8Array ↔ { __b64 } codec for the JSON HTTP transport
    ├── types.ts         # Project, NoteMeta, ChatMessage, tool types (+ re-exports bots/planner/kanban types)
    ├── bots.ts          # bots types (BotProfile, GroupMessage, …) + PURE routing logic (tag extraction, relay policy, assign parsing, memory merge) shared by main + renderer + tests
    ├── kanban.ts        # kanban board types + pure helpers (normalize, lookups, due-date formatting) shared by main + renderer + tests
    ├── planner.ts       # pure planner engine (dates, status rules, rollups) shared by main + renderer + tests
    ├── snapshots.ts     # pure snapshot helpers (filename codec, canonical hash input, GFS prune plan) shared by main + renderer + tests
    └── scheduleJobs.ts  # scheduled-jobs types + PURE schedule math (time-rule expansion, ±2-min exact window, next-run computation, retention plan) shared by main + renderer + tests
````

### Security invariants (do not break)

- The renderer must **never** access the network or filesystem; all I/O goes through IPC to the main process.
- The AI API key lives only in `userData/ai-provider.json` (chmod 600), read by the main process — never bundle it in the renderer. Keys are plain text across all profiles (no encryption).
- Chat HTML is rendered via `react-markdown` with raw HTML escaped (XSS-safe); `<think>` blocks and user/error messages stay plain text.
- Chart rasterization (Chart.js onto `@napi-rs/canvas`/skia) must stay isolated in a worker process (`chart-render-worker.js`, spawned via `Host.spawnWorker` by `chartRenderer.ts` — Electron utility process on desktop, Node child process in the web server): a native segfault there must only fail the in-flight render tool, never crash the app. Module chart tools must call `renderChartIsolated`, never `renderChartPng` on the main process. The worker is a second `main` entry in `electron.vite.config.ts`; `PTNOTES_CHART_WORKER` env overrides its path for tests.
- Diagram rendering (mermaid DSL → SVG via the jsdom/svgdom shim, rasterized by `@resvg/resvg-js`) must stay isolated in a worker process (`diagram-render-worker.js`, spawned via `Host.spawnWorker` by `diagramRenderer.ts`): heavy DOM parsing and any native crash there must only fail the in-flight render tool, never crash the app. Module diagram tools must call `renderDiagramIsolated`, never render mermaid on the main process. The worker is a `main` entry in `electron.vite.config.ts`; `PTNOTES_DIAGRAM_WORKER` env overrides its path for tests. Mermaid is ESM-only, so it is always loaded via dynamic `import()`.
- The note editor's mermaid code blocks (Edit / Split / Preview) reuse the same isolated renderer through the `diagrams:render` IPC (SVG only — the PNG buffer is dropped). The preview embeds the worker's SVG as a base64 data-URI `<img>` in the renderer (XML-inside-`<img>` never executes scripts, so no XSS surface; CSP `img-src data:` covers it). The block's preview **mode** is a transient node attribute (`mermaidMode`, `parseHTML` resets to `edit`) dispatched with `addToHistory: false` — it must never be serialized to markdown or enter undo history. The pure extension lives in `mermaidCodeBlock.ts` (React-free; `mermaidNodeView.tsx` wraps it with `ReactNodeViewRenderer`).
- Infographic rendering (`@antv/infographic` SSR entry onto a `linkedom` DOM shim, rasterized by `@resvg/resvg-js`) must stay isolated in a worker process (`infographic-render-worker.js`, spawned via `Host.spawnWorker` by `infographicRenderer.ts`): the SSR renderer installs browser-like globals (`window`/`document`/DOM classes) that it never restores, so the shared renderer snapshots/restores those globals around every render, and a heavy SSR/DOM render or native crash must only fail the in-flight render tool, never crash the app. Module infographic tools must call `renderInfographicIsolated`, never render on the main process. The worker is a `main` entry in `electron.vite.config.ts`; `PTNOTES_INFOGRAPHIC_WORKER` env overrides its path for tests. The SSR renderer only completes when the design has a `data` block. Icons are the one resource the package would otherwise fetch remotely, so only local **`mdi/<name>`** icons render (resolved from the bundled `@mdi/js` catalog by a registered `registerResourceLoader` in `loadInfographic` that always returns an inline `<symbol>` and never null); `illus` fields are always stripped, non-`mdi/` icon sources are dropped, and items that omit an icon get a matching name auto-filled from the item label — so the worker never queries the package's remote icon service.
- The **web UI server** (`ptnotes web` — either the Node entry `src/main/server/index.ts` or the Electron `web` subcommand, which forks that same entry — and `src/main/rpc/httpServer.ts`) is a `node:http` server that exposes the very same RPC registry the renderer uses over IPC — it must never widen the surface beyond the existing channels. It requires a session (random token or `--token`) delivered as an `HttpOnly; SameSite=Strict` cookie (or `Authorization: Bearer`), compares tokens with a constant-time compare, and when bound to loopback validates the `Host` header against `127.0.0.1`/`localhost`/`::1` to block DNS rebinding; `--no-auth` is the only way out and is announced as trusted-network-only. `GET /api/file` must stay realpath-restricted to the current project root (the desktop `ptfile://` protocol's absolute-path freedom must not be replicated), request bodies are capped (128 MB), and `Origin` (when present) must match the host. The server binds only from `ptnotes web` (Electron subcommand or Docker/Node server) — never from the desktop UI.
- PDF page rasterization (pdf.js legacy build onto `@napi-rs/canvas`) must stay isolated in a worker process (`pdf-render-worker.js`, spawned via `Host.spawnWorker` by `pdfRenderer.ts`): a native crash or heavy render there must only fail the in-flight page render, never crash the app. File-explorer PDF tools (`pdf:info` / `pdf:renderPage`) must go through `pdfRenderer.ts`, never call `pdfRenderCore` directly on the main process. The worker is a `main` entry in `electron.vite.config.ts`; `PTNOTES_PDF_WORKER` env overrides its path for tests. The `@napi-rs/canvas` globals (`DOMMatrix`/`ImageData`/`Path2D`) are installed before the pdf.js legacy build loads so both share one native canvas module. PDF structure edits (reorder/delete/rotate/merge) are pure `pdf-lib` buffer operations in `src/main/pdf/ops.ts` — they never modify the source file; saves always write a new file.

### Conventions

- Follow existing patterns in neighboring files (store actions, IPC handler shapes, component style).
- Project names and note/chat ids are slugified and validated before building file paths (see `validateNoteId` / `chatDir` in `PTNotesService`).
- Kanban storage is a JSON board file (`kanban/board.json`): columns + a flat `cards[]` (array order = card order); card ids are UUIDs. A legacy `TODO.md` in a project folder migrates to the board on first load (open lines → To Do, checked lines → Done) and is deleted. **All kanban mutations (UI, chat tools, background runs) go through the granular `*Kanban*` service methods under the per-project lock — never whole-board saves.** Card field edits must not touch `comments` (comments only change via the dedicated comment methods), so background comments added while a card modal is open survive.
- Use existing utilities; do not add new dependencies without checking `package.json`.
- Do not add comments unless necessary.

## UI layout

```
┌──────────────────────────────────────────────────────────────┐
│ ⚙ Project A ▾ [New Project]   [Settings] [🧩 Module] [💬 Chat]│
├─────────────────┬────────────────────────────────────────────┤
│ Notes│Kanban│    │  Editor area        │  Module / Chat drawer│
│ Planner          │  ┌ toolbar ───────┐ │  (collapsible,       │
│ ▸ note 1        │  │ TipTap editor  │ │  one view at a time) │
│ ▸ note 2        │  └────────────────┘ │                      │
│ [+ New note]    │                     │                      │
└─────────────────┴────────────────────┴──────────────────────┘
```

- **Top bar:** current project name with dropdown (switch / new / rename / delete), Settings, and a **Chat / Module** segmented view toggle (`mdiChatProcessingOutline` / `mdiPuzzleOutline`). Both views share the collapsible right-side drawer, showing **Chat or Module one at a time**; the Module button is disabled when no project is open. Shortcuts: `⌘⇧C`/`Ctrl+Shift+C` toggles chat, `⌘⇧M`/`Ctrl+Shift+M` toggles modules.
- **Middle column:** tabs for Notes (list + create/rename/delete), Kanban (columns + cards with drag & drop), and Planner (project schedules — see [Planner](#planner)).
  - **Last opened memory:** each project remembers its last opened note and planner schedule in renderer `localStorage` (`ptnotes:last-note:<project>` / `ptnotes:last-schedule:<project>`). Switching projects auto-reopens the remembered item for the active tab (Notes or Planner), and app start auto-opens the last note; activating the Notes/Planner V-tab also restores it after a project switch made from another view.
  - **Kanban:** the sidebar (`KanbanPanel`) lists columns with collapsible card rows (context menus for cards and columns; add/rename/delete column, delete card); the main area (`KanbanBoard`) renders the columns horizontally with native HTML5 drag & drop (drop before/append within a column, or onto another column). Clicking a card opens the unified create/edit modal (`KanbanCardModal`: title, column, priority, due date, story points, assignee, labels, description, key/value attributes, comments with add/edit/delete, two-step delete). The store's `kanban` board mirrors the file: every edit is a **granular mutation** (card/comment/column create/update/move/delete via the matching `kanban:*` IPC) — never a whole-board save — so background writers (chat tools, module runs) mutating the same board under the per-project lock cannot be clobbered; the store adopts the board returned by each operation (re-fetch on error). Card field edits never touch `comments`; comments only change through comment operations.
  - **Main area:** TipTap WYSIWYG editor for notes; auto-save to `.md` ~800ms after edits (debounced). The toolbar includes an **underline** button (StarterKit v3 registers `Underline`; markdown round-trips as GitLab-style `++text++`). Links in the editor use a custom `<span>` implementation to disable default browser navigation; they require Cmd/Ctrl+click to navigate: external links open in the OS browser, while `note:`, `skill:`, and `file:` links open the note, skill editor, or reveal the file in Finder, respectively.
  - **Wiki links:** typing `[[` at the caret opens a note picker under the caret (flips above near the viewport bottom; `↑`/`↓` move, `Enter`/`Tab` insert, `Esc` dismisses, mouse click inserts; rows reuse the chat `.mention-item` styling). Picking a note inserts the closing `]]` and renders the note as a link chip with the brackets hidden; typing `]` likewise commits the typed name and auto-closes the link (a habitually typed second `]` is ignored). Link names use the note filename format — typed, pasted and markdown-loaded `[[Name]]` tokens are slugified (`[[Name]]` → `[[name]]`), so the link text always matches the note id. Links resolve by exact id/name (or filename slug) only — a `[[test]]` link pointing at a missing note never falls back to a longer `test-…` note. When the filter has no match the picker shows an **Add new link “slug”** row instead of "No notes found"; `Enter`/`Tab`/click inserts that link. Links whose note does not exist yet render in the danger/red color, their Cmd/Ctrl hover tooltip reads `New note: …` instead of `Open note: …`, and Cmd/Ctrl+click creates that note and opens it (the same applies to `[text](missing.md)` links). The markdown keeps the portable `[[name]]` syntax through a custom inline `wikiLink` node (`src/renderer/src/editor/wikiLink.ts`) with a `@tiptap/markdown` tokenizer/serializer, so it round-trips verbatim (including RAW mode); manually typed or pasted `[[...]]` converts through input/paste rules. Chips render through the normal `note:` link plumbing (Cmd/Ctrl+click opens the note, hover tooltip), and the picker never opens inside code blocks or inline code.
  - **`[text](note.md)` note links:** a scheme-less relative markdown link ending in `.md` (e.g. `[Plan](project-plan.md)`, `./thing.md`, `notes/thing.md#top`) is resolved as an internal note link — Cmd/Ctrl+click opens the matching note (exact id/name, then slug, then substring) and the tooltip reads `Open note: …`. External/absolute hrefs, other extensions, anchors and scheme links are untouched; the markdown is stored and round-trips verbatim (`noteNameFromMdHref` in `src/shared/noteLinks.ts`).
  - **Renaming a note updates incoming links:** `PTNotesService.renameNote` rewrites every `[[old]]` and `[label](old.md)` reference inside the project's notes to the new id (directory prefixes, `#fragment`/`?query` suffixes, extension case and the link label are preserved; fenced code blocks and inline code spans are left alone). The pure rewriter is `rewriteNoteLinks` in `src/shared/noteLinks.ts`. The IPC result carries the renamed `note` plus the ids of every rewritten note, so the renderer reloads the open note when its file changed and the editor shows the updated link instead of a broken one.

- **Format helper (bubble popup):** selecting text shows an icon-only bubble (`BubbleMenu` from `@tiptap/react/menus` — no new dependency) with **Bold / Italic / Underline / Strikethrough / Inline code** buttons (active states + tooltips); a circular `mdiCloseCircle` X button in its top-right corner closes it and turns the feature off. Enabled by default, persisted in `localStorage` (`ptnotes:formatHelper`), and toggled from a status-bar button on the right (icon + label).
- **Right-click format menu:** right-clicking in the editor (outside a table) always shows a `note-menu` with the same five actions — keeps the selection when the click is inside it, otherwise moves the cursor to the click point. Opening the menu hides the bubble popup (`setMeta('hide')`); closing it never re-shows the bubble (it only returns on a fresh selection). The table right-click menu is unchanged.
- **Show Raw toggle:** a second status-bar button (left of the Format helper button, label "RAW") swaps the toolbar + TipTap view for a plain markdown `<textarea>` (`editor-raw`: monospace, `spellCheck={false}`, `autoFocus`). Edits auto-save debounced ~800ms (reuses the editor's `saveTimer`); leaving raw mode re-syncs the TipTap doc via `setContent(rawText, { contentType: 'markdown', emitUpdate: false })`. The toggle is **component-local only** — never persisted and resets to off on every note change (the editor remounts via `key={activeNoteId}`).
- **Find & replace:** `Cmd/Ctrl+F` or the magnify toolbar button (left of Undo) opens a find bar: search input with a `current/total` counter, previous/next, match-case toggle, replace input, and **Replace** / **Replace all**. Highlights are pure **ProseMirror decorations** (never mutate the doc, so markdown round-trip/undo/auto-save are untouched). The engine is a custom `FindReplace` extension (`src/renderer/src/editor/findReplace.ts`) with the match algorithm kept as a pure, unit-tested function in `src/shared/find.ts` (`findMatchesInTextRuns`: regex-escaped literal query, `matchCase` flag, whitespace-only matches skipped). Text runs are grouped per block (`buildTextRuns`), so matches span inline marks (bold/link) but never cross paragraph boundaries. Typing/step/replace-current all select the match and scroll the editor to it via `view.coordsAtPos` + manual `.editor-content` scrolling (`scrollMatchIntoView` — ProseMirror's own `scrollToSelection` silently no-ops when DOM focus is in the find input, not the editor). `Escape` closes and refocuses the editor; the bar is hidden in raw mode.

## IPC surface (window.ptnotes)

The channel names and shapes below are the contract for **both** transports: the desktop preload maps them 1:1 onto `ipcRenderer`, and the web UI maps them 1:1 onto `POST /api/invoke` (see [Web UI mode](#web-ui-mode)). Add a channel in `src/shared/api.ts` (`createApi`) **and** register it with `rpc.handle` — the two must stay in step.

- **Projects:** `list` (returns `pathExists` per project), `create`, `rename`, `delete`, `recreate` (rebuild folder for a project whose path is missing)
- **Notes:** `list`, `read`, `save`, `create`, `rename`, `delete`; `export` builds `<note>.md`, or `<note>.zip` with the note plus its referenced gallery `images/` (native save dialog on desktop, blob download in the web UI)
- **Kanban:** `load` (board; migrates a legacy `TODO.md` on first load and deletes it); granular mutators, each returning the updated board: cards (`createCard`, `updateCard` — may replace `comments` as a whole array, `moveCard` with in-column index, `deleteCard`), comments (`addComment`, `updateComment`, `deleteComment`), columns (`addColumn` slugified + uniqueness-checked, `updateColumn` — re-slugs and remaps the column's cards, `moveColumn`, `deleteColumn` with `move`/`delete` card mode and a ≥1-column guard); archive (`loadArchive`, `archiveCard`, `restoreCard`/`restoreCards`, `deleteArchivedCard`/`deleteArchivedCards`, `clearArchive`). All mutations run under the per-project kanban lock (atomic tmp+rename).
- **Planner:** `list` (schedule metas), `read` (full schedule or `null`), `save` (atomic tmp+rename), `create` (slugified id), `rename`, `delete`; `getCalendar` (defaults to Mon–Fri), `saveCalendar` (normalized); `exportExcel` (validated `PlannerExportPayload` → native save dialog → ExcelJS workbook written in the main process, `{ ok, path?, canceled?, error? }`). All ids validated with `validateScheduleId` (same rule as the note-id guard). Plus `setEditActive` (renderer→main `send`: gates the main-process `before-input-event` shortcut interception) and `onUndoRedo` (main→renderer: forwards `⌘Z`/`⇧⌘Z`/`Ctrl+Y` to the planner editor — see [Editor (PlannerEditor)](#editor-plannereditor)).
- **Snapshots:** `list(project, scheduleId)` (metas newest-first, tags merged), `read` (one snapshot's `Schedule` or `null`), `restore` (captures the current content first, then writes the snapshot back with the current id + fresh `updatedAt`), `setTag` (`null` clears), `delete` (explicit removal — the only way a tagged snapshot disappears). See [Planner snapshots](#planner-snapshots).
- **Database:** `list` (metas with size/mtime/table+view counts), `create`, `rename`, `delete`; `schema` (tables + views with columns, PK, flags and CREATE SQL), `query` (structured filters/search/sort/paging; BLOB cells as `{ blobSize }`), `createTable`, `alterTable` (rebuild), `deleteTable`, `insertRow`, `updateRow`, `deleteRow`, `runSql` (one statement; writes auto-backup), saved queries `listQueries`/`saveQuery`/`deleteQuery`, views `saveView`/`deleteView`, forms `listForms`/`saveForm`/`deleteForm`/`runFormOptionQuery`, backups `listBackups`/`createBackup`/`deleteBackup`/`restoreBackup`, and `readBlob` (preview bytes for a row key + column: image data URL, UTF-8 text, or hex dump). All ids/filenames/identifiers validated, statements run through the isolated `database-worker` (in-process fallback in plain-Node tests) under the authorizer, one DB open/close per call in DELETE mode. See [Database workspace](#database-workspace).
- **Chat history:** `list`, `read`, `write`, `delete`, `rename`, `readTrace` (raw AI trace `AiTraceFile` for a session, or `null`)
- **AI:** `send` (message → streamed reply; takes `sessionId` so the run is traced), `getConfig`, `setConfig`, `listModels(baseUrl, apiKey)`, `generateTitle` (takes `sessionId`; the title call is traced into the session's trace file), `stop`, `clear`, `confirmResponse`, `askResponse` (human-in-the-loop answers for `ask_user`), `onStreamEvent` (token chunks + tool-call logs + confirm events)
- **Settings:** `get` (returns `{ rootDir }`), `getAbout` (app name/version + Electron/Chromium/Node versions for the About pane), `chooseRoot` (native folder picker), `changeRoot` (moves data + persists + returns new `{ rootDir }`)
- **MCP server (built-in):** `getStatus` (enabled/running/port/url/token/listenOnAllInterfaces/listenAddress/networkUrls/sessionCount/toolCount/error), `update(patch)` (patch `enabled`/`port`/`token`/`listenOnAllInterfaces`, persists to settings + (re)starts the host), `regenerateToken` (new bearer token + restart). The server itself is not an IPC surface — local clients speak MCP over `http://127.0.0.1:<port>/mcp`; after explicitly enabling all-interface access, `networkUrls` contains locally detected non-internal IPv4 endpoints for selection in the client configuration.
- **Skills:** `list(project)` (returns `{ global, project }` metas), `read(project, scope, name)` (full content), `save(project, scope, name, { description, content, enabled? })` (upsert → `SkillMeta`), `setEnabled(project, scope, name, enabled)` (toggle → `SkillMeta`), `move(project, scope, name, toScope)` (relocates the skill folder between scopes → `SkillMeta`), `delete(project, scope, name)` (→ boolean)
- **PDF:** `supportsUpload` (returns the AI settings `uploadPdfEnabled` toggle — user-controlled), `upload` (raw PDF via provider Responses API `input_file` — uploads base64 through the Files API, falling back to inline `file_data`; takes `sessionId` so the upload exchange is traced into the session's trace file), `info` (page count + base rotations via the isolated pdf.js render worker; 50 MB / 500-page caps), `renderPage` (one JPEG page thumbnail at ~200px width, optional 0/90/180/270 rotation), `rebuild` (pdf-lib page rebuild — ordered `PdfPageEdit[]` reorders/deletes/rotates pages; writes a NEW `name (pages).pdf` beside the source and returns its relative path), `merge` (pdf-lib merge of the selected PDFs in array order into `destSubpath` as `destName` — default `merged.pdf`, `.pdf` forced, conflict suffix; 20 files / 500 pages / 100 MB caps)
- **Files:** `list` (`<project>/files/*` — PDF + any text file — for the chat `#` picker), `getPathForFile` (dropped file path via `webUtils`, never `File.path`), `copyToProject` (content-based: any text file + PDFs copied into `<project>/files/`; non-PDF binaries rejected), `extract` (local text → `{ text, pageCount, charCount, truncated }`; pdfjs-dist for `.pdf`, raw text for any text file), `reveal` (`shell.showItemInFolder`)
- **Clipboard (desktop only):** `readImage(source)` (bytes + MIME for an absolute path, `ptfile://`, `http(s):` or `data:` image — used when copying an editor image out), `writeImage(data, source?, alt?)` (writes a standard image copy — a PNG bitmap, a `text/html` `<img>` whose `src` is an absolute `file:` URL, and the file reference `public.file-url` on macOS / `text/uri-list` elsewhere, with clipboard-only images materialized as a temp PNG — atomically via one `ClipboardItem`). No `text/plain` flavor: that only pasted markdown. The HTML URL must be absolute because Word/Pages paste the HTML flavor and silently drop a relative `src`. Both reject in the web UI: the browser writes its own clipboard with the Async Clipboard API (`src/renderer/src/editor/imageClipboard.ts`, PNG + HTML, no `text/plain` markdown flavor), and editor paste reads images from both `clipboardData.files` and `clipboardData.items`, synthesizing a filename extension from the MIME type when the browser exposes an extensionless/nameless image file (`src/renderer/src/editor/imagePaste.ts`), so the web surface gains no arbitrary-file read.
- **Modules:** `list`, `listAvailable`, `setEnabled`, `start`, `startModule`, `stop`, `retry`, `reveal` (optional `filePath` to reveal a specific file of a multi-file run; defaults to the primary `outputFile`), `deleteRun`, `clearHistory`, `readChat` (per-run subagent transcript: live in-memory for active runs, persisted `<project>/.data/modules/<runId>.chat.json` otherwise), `readTrace` (per-run raw AI trace `AiTraceFile`: live from the runner for active runs, else disk). A run records **every** deliverable in `outputFiles` (one 📄 reveal pill each on the card; the first is also `outputFile`); `deleteRun`/`clearHistory` with the delete-output option removes them all. A run may also carry a `result` payload (submitted via `submit_result`) and an `expectResult` spec (from `start_module`'s `expect` argument). Hidden `bot-task` runs never appear in `listAvailable`/Settings and are never deleted by the Modules panel's `clearHistory`; the bots surface exposes them instead (below).
- **Bots:** `listBots`, `saveBot(input)`, `deleteBot(id)` (also drops the bot from every group roster of every project that already has a `groupchat.db`; leader falls back to the first remaining member), `listMemories(project, botId?)`, `deleteMemory(project, botId, memoryId)`; `listGroups(project)` (also reconciles the task queue: rows left `running` by a crash are dropped, and prunes roster ids of since-deleted bots with the same leader fallback — healing rosters written after the delete (a project that had no DB yet, a file synced from another machine) — and reconciles stale pending ask messages), `readGroup(project, groupId, {limit?, beforeSeq?}?) → GroupChatData` (meta + messages + summary; without paging options it returns the full history — what the orchestrator uses for the transcript — while with `{limit, beforeSeq?}` it returns a page plus `hasMore`/`oldestSeq`; the UI loads the latest `GROUP_CHAT_PAGE_SIZE` messages and prepends older pages on scroll-up, keeping viewport position), `createGroup(project, {title, botIds, leaderBotId})` (1–8 bots, leader must be a member), `updateGroup` (same roster rules), `deleteGroup`, `clearGroupMessages` (stop + cancel live bot-task runs with suppressed reports + drop queue rows); `send(project, groupId, text)` (resolves when the whole orchestration settles), `stop(project, groupId)`, `askResponse(project, groupId, messageId, answers, cancelled)` (resolves a pending bot-task ask; returns whether a pending ask was found); `listTasks(project) → ModuleRun[]` (bot-task runs only), `clearTaskHistory(project, deleteOutputFiles?)`, `readTrace(project, groupId)`; `onEvent(cb)` subscribing to `bots:event` (broadcast to **all windows**): `message` (persisted GroupMessage), `turn-start`/`turn-end` (typing indicator), `group-updated`, `summary`, `error`.
- **Jobs:** `list(project)` (jobs, also reconciles run rows left `running` by a crash), `save(project, input)` (create when `id` absent / update), `setEnabled(project, id, enabled)`, `delete(project, id)` (drops jobs + its run rows), `runNow(project, id)` (execute immediately, bypassing the schedule check), `runs(project, jobId, limit)` (recent run history for the detail panel), `readTrace(project, runId)`; `onEvent(cb)` subscribing to `jobs:event` (broadcast to **all windows**; unfocused windows also flash the taskbar): `notify` (a job produced user-visible output) and `runs-changed` (run finished — overlay reloads jobs).

## AI chat feature

### Flow

```
ChatPanel (renderer) ──send──▶ Main process
   ▲                              │  chatSession
   │◀──── stream events ──────────┼─▶ OpenAI-compatible chat.completions (stream: true)
   │◀──── tool results ───────────┼─▶ tool executors → PTNotesService / search
```

- Renderer never calls the network; API key stays in main process.
- Tool-call loop: model requests tools → executor runs them → results fed back as `tool` messages → loop until final text reply. Capped at 12 iterations per user message (`MAX_TOOL_ITERATIONS`); when the cap is hit and the model still wants to continue, the user is asked via the `ask` dialog how to proceed: allow 12 more steps, allow until finished, or stop (closing the dialog = stop).
- Chat operates on the **currently active project** by default.
- Tool errors are returned to the model so it can self-correct.
- Session is kept in memory per project (`sessions` map) so closing the drawer and reopening continues the same conversation.
- Each `ai:send` call receives the renderer's current thread as `history`; the session is re-seeded from it only when it has no in-memory messages yet (fresh session — e.g. after `ai:clear` on New Chat / opening a historical chat), so reopening a historical chat (or switching sessions) keeps the correct model context. Within a live conversation the in-memory messages are kept, so context annotations (below) persist across turns.
- The system prompt is kept **static** per project/date/skills (rebuilt each send only to refresh the skills index) — the active note/schedule are intentionally _not_ part of it, so providers can reuse their prompt-prefix cache across turns.
- Each `ai:send` also forwards the currently **active note** and **active schedule** (`activeNoteId` / `activeScheduleId` from the renderer store). Instead of the system prompt, the changed active context is appended as a **context suffix** to the user message — e.g. `[Context] Active note: "…".` / `[Context] Active schedule: "…".` — and only when it **changed** since the last send (the first message of a conversation always includes it). This keeps "this note", "the current note" or "the active note" working: the model learns the active note from the suffix and calls `read_note` **without a `title`**, which resolves to the note the user is viewing. The suffix is hidden from the chat bubble (the renderer displays its own raw user text) and visible only in the raw AI trace.
- The system prompt also lists available **enabled** skills (name + description per skill, global + project)
  and is **rebuilt on every `send()`** (`ensureSystemPrompt` → `renderSkillsIndex`), so skills
  created/edited/toggled in Settings apply mid-session. The model calls `read_skill` to load full content
  when a skill is relevant; disabled skills are excluded from the index and refused by `read_skill`.
- **Module subagents** get the same skills index injected into their (static) system prompt — but only
  when at least one skill is enabled. Modules are offered `read_skill` (with optional `file` param for sibling files) from the base
  tool set, while `create_skill` / `delete_skill` are **excluded** so background modules can read skills
  but never mutate them.
- A `!` kanban mention inserts `kanban:<card title>` which is sent to the model as-is.
- A `#` file mention inserts `file:<filename>` (or `file:<subfolder>/<filename>` picked by
  drilling into folders with `/`); the system prompt instructs the AI that a
  `file:<filename>` message means it must call `read_file` (content-based local extraction;
  `.pdf` via pdfjs-dist, `.docx` via jszip+cheerio as markdown-style text, any text file as raw
  text) before responding — so previously dropped files can be reused without re-dragging. Long
  content is truncated at 240,000 characters; the system prompt tells the AI to follow up with
  the `read_file` `page` parameter (1-based — that PDF page, or a 240k-character window for
  text/Word files) using the `totalPages` reported in the result.
- The system prompt includes an orchestration guideline: delegate parallel deliverables to
  background modules via `start_module` (passing `expect` to specify the result payload), then
  call `wait_modules` with all runIds and continue with the returned results; never wait when the
  module output is not needed. When delegating, the main agent passes source material as inline
  references in the prompt — `note:<notename>`, `file:<filename>`, `plan:<schedule id or name>`
  — instead of reading them itself first; every module subagent's system prompt explains how to
  resolve these references (`read_note` / `read_file` / `list_schedules` + `read_schedule`).

### Module result + multi-module waiting

- A module run with an `expectResult` (set via the `expect` argument of `start_module`) requires
  the subagent to call `submit_result` before finishing; the payload is stored on
  `ModuleRun.result` and surfaced to the main chat via the `wait_modules` tool result.
- `ModuleRunManager.waitForRuns(project, runIds, timeoutMs?, isStopped?)` blocks (event-driven,
  default 600s timeout, ~500ms `isStopped` poll) until every listed run is terminal and returns
  `status` / `result` / `outputFiles` / `summary` / `error` per run in input order.
- The `'result'` module event broadcasts the submitted payload (also propagated on the `done`
  event); runs keep running independently if the chat is stopped — only the wait returns early.
- While the chat is inside `wait_modules`, a `'waiting'` stream event (with `runIds`) is emitted
  and the drawer shows "Waiting for N module run(s)…".

### Subagent tool-call lifecycle

- The module runner mirrors the main chat's tool lifecycle: `'tool'` **module** events carry a
  `ToolCallInfo` with transient `status` — `receiving` (once per call while its id+name stream
  in), `queued` (all calls of a turn, after the stream completes), `running`, then a final
  `done` (with `ok` + raw `result`). Calls rejected by the mandatory-first-`set_plan` guard
  settle straight from `queued` to `done` with `ok:false`.
- These events are transient (never persisted on `ModuleRun`; `handleUpdate` skips the run-file
  write for them). The renderer keeps them in the store's per-runId `moduleToolCalls` slice:
  rows are dropped when a call settles and the whole entry is cleared when the run reaches a
  terminal status. `ModuleCard` shows the in-flight calls as compact live rows under the title.

### Raw AI trace

- Every app↔provider exchange is persisted as a readable **JSONL** trace file (one record
  per line, appended — the file is never rewritten): chat
  `<project>/.data/chat/<sessionId>.trace.jsonl` and module
  `<project>/.data/modules/<runId>.trace.jsonl`. The first record is a **header**
  (`{ type: 'header', project, key, kind, startedAt }`); every following line is one
  `AiTraceEntry` — one per logical message, with `seq`, `role`
  (`system` / `user` / `assistant` / `tool`), `ts`, `durationMs`, and `content`:
  - `system` — the system prompt sent, written only once per trace file (the first send;
    later sends skip it, detected via `chatTraceMeta`).
  - `user` — a user prompt, including any auto-appended active note/schedule context suffix (PDF uploads also carry a `file: { filename, file_id }` reference).
  - `assistant` — an AI reply: `content` / `reasoning`, the `toolCalls` it issued (payload
    `{ id, name, args }`), `finishReason`, `usage`, plus `model` / `baseUrl` / `endpoint`.
  - `tool` — a tool response: `name`, `toolCallId`, `content` (the result), and `durationMs`.
    Auxiliary AI calls (PDF upload via the Responses API, background chat title generation)
    are traced into the current chat's trace file too.
- **Never logged:** the API key and the PDF base64 payload (only `file_id`/filename). Tracing
  is best-effort and non-fatal.
- Trace files live inside `<project>/.data/`, so they follow the delete (`deleteChat`,
  `deleteModuleRun`, `clearModuleHistoryRuns`), retry (trace cleared for a new run) and
  migration paths of their chat/module files. Legacy single-JSON `.trace.json` files are
  migrated to JSONL lazily on first read.
- Recording happens entirely in the main process (`AiTraceRecorder` in `src/main/ai/trace.ts`):
  `chatSession.ts` (`send`/`uploadPdf`/`runTurn`), `modules/runner.ts` (one entry per
  assistant reply / tool response, flushed alongside `persistChat()`; the runner's
  `toTranscript` stamps per-message timestamps). The recorder appends its records as JSONL
  lines (header record first when the file is new); `seq` stays monotonic per file via
  `initialSeq` (the existing entry count at recorder creation). The renderer only reads
  traces back over IPC (parsed back into an `AiTraceFile`).
- **Viewer:** a read-only modal (raw formatted JSON) with **Reveal in Finder** and
  **Copy JSON** — an AI-trace icon button (timeline-clock) on each chat-history item, a
  chat-panel header trace button for the active session (`chat.readTrace`), and an AI-trace
  icon button on the module run's transcript overlay (`modules.readTrace`). If no trace
  exists, the modal shows "No trace data found for this session." instead of loading.

### Tools (27 built-in + 3 database toolset + 12 browser = 42 total)

| Tool                    | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `create_note`           | new `.md` in project `notes/`; if the title already exists, replace its entire content (full rewrite)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `update_note`           | line-based, diff-style edits to an existing note: `edits` array of `{startLine, endLine, content}` hunks (1-based inclusive, `read_note` convention) — a hunk replaces lines `startLine..endLine`; `endLine = startLine - 1` inserts before `startLine`; `startLine = totalLines + 1` appends; empty `content` deletes; all hunks reference the original line numbers and are applied bottom-up in one atomic write; the note must exist (else error pointing to `create_note`)                                                                                                                                                                                                                                                                                                                                                                                                      |
| `list_notes`            | list all note titles; with optional `query`, search note titles + content and return matching names + snippet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `read_note`             | model context; omit `title` to read the currently active note (the one the user is viewing); optional `startLine`/`endLine` (1-based, inclusive) read a portion — content is **line-numbered** (each line prefixed with its 1-based line number and `": "`, absolute numbers even for ranged reads) so the model can target `update_note` hunks exactly; response always includes `totalLines`, effective `startLine`/`endLine` when ranged                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `delete_note`           | delete one or more notes (requires user confirmation dialog)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `list_kanban_cards`     | model context; all cards grouped by column (id, priority, due date, labels, assignee, story points)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `create_kanban_card`    | new card (required `title`; optional description, `column` matched by name — default "To Do" —, priority, labels, dueDate, storyPoints, assignee, key/value attributes)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `update_kanban_card`    | update fields of an existing card (matched by title, case-insensitive); only the provided fields are changed, `null` clears, `newTitle` renames                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `move_kanban_card`      | move a card (matched by title) to another column (matched by name)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `delete_kanban_card`    | delete a card (matched by title; requires user confirmation dialog)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `read_file`             | extract text of a project file locally via `readFileAsText` (pdfjs-dist for `.pdf`, jszip+cheerio for `.docx` as markdown-style text — headings, paragraphs and tables, exceljs for `.xlsx`/`.xlsm` with optional `query` — `workspace=<name\|n>` sheet filter or `list=workspace` index/name list, raw text for any text file); the `name` is a path relative to the project files folder and may include subfolders (`docs/report.pdf`), resolved by `projectFilePath` with traversal guards; when the file is not found the error lists every file recursively via `listFilesDeep` (capped at 500 relative paths); content is truncated at 240,000 characters — the optional `page` parameter (1-based) reads one page: that PDF page, or a 240k-character window for text/Word files (rejected for Excel); the result reports `totalPages` so the AI can page through long files |
| `create_skill`          | upsert a skill (`scope`: `global`/`project`) from name + description + content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `read_skill`            | load a skill's `SKILL.md` or a sibling file inside that skill folder (`file` param, relative path like `FORMAT.md` or `doc/DOC.md`); skills are listed in the system prompt, no separate `list_skills`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `delete_skill`          | delete a skill (requires user confirmation dialog)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `web_search`            | DuckDuckGo HTML search, no API key, Node fetch in main (user-agent header, rate-limit errors surfaced to model)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `web_fetch`             | direct fetch + cheerio local parse (strip scripts/styles/nav, extract title + readable text) — fully private                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ask_user`              | ask the user 1–8 choice/free-text questions in a wizard dialog (radio / checkboxes / free text); single single-select question submits on click (no confirm pane); `secret: true` questions use a masked input and the answer is returned to the model as a `${SECRET:<id>}` token (see below); chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `start_module`          | chat-only; start a background module (with optional `expect` result spec); returns `runId` immediately                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `wait_modules`          | chat-only; block (event-driven, timeout + stop-cancel) until every listed run is terminal, return their `status`/`result`/`outputFiles`/`summary`/`error`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `submit_result`         | module-only; a module subagent submits its result payload (JSON/markdown/plain text) before finishing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `list_schedules`        | model context (id, name, task count)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `read_schedule`         | full task tree with rolled-up parent values; match schedule by id or name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `create_schedule`       | new empty schedule; returns id + name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `update_schedule`       | rename a schedule (match by id or name)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `add_task`              | add a task (optional parent nesting); planStart+planEnd or planStart+duration — the missing value is computed; `addAfter` without `parent` infers the parent (sibling of the matched task); batch mode via `tasks` array (up to 30 records per call; top-level fields are defaults, per-record overrides; per-record ok/error results; no code-enforced limit)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `update_task`           | update a task's fields (match by id, task number or title); plan date edits re-derive the other value (end-date-fixed); plan-field edits on parents are rejected (derived from children); `parent`/`addAfter` moves the task (and its subtree) — `addAfter` without `parent` infers the parent (sibling of the matched task), explicit empty `parent` → top level, cycle-safe; batch mode via `tasks` array (up to 30 records per call; top-level fields are defaults, per-record overrides; per-record ok/error results; no code-enforced limit)                                                                                                                                                                                                                                                                                                                                    |
| `set_calendar`          | set week + holidays; re-rolls all schedules so parent durations reflect the new calendar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `browser_navigate`      | navigate browser to URL; returns structured JSON snapshot; chat-only, requires enabled Browser toolset                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `browser_navigate_back` | navigate browser back one page; returns structured JSON snapshot; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `browser_snapshot`      | capture structured accessibility snapshot (JSON tree with role, name, ref per visible element); supports `depth` and `boxes` params; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `browser_click`         | click an element by `ref` (from snapshot) or visible text (fallback with visibility filter); chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `browser_type`          | type text into a form input by `ref` or placeholder/label; optional `pressEnter`; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `browser_select_option` | select an option in a `<select>` dropdown by `ref` or accessible name; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `browser_press_key`     | press a keyboard key (Enter, Escape, Tab, etc.); chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `browser_screenshot`    | take a PNG screenshot to `<project>/screenshots/`; optional `project` param (defaults to the active project, errors if none); chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `browser_evaluate`      | execute JavaScript on the page; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `browser_wait_for`      | wait for a CSS selector, text, or timeout; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `browser_set_mode`      | switch headful/headless (relaunches browser); persists preference to config; headless requires `ask_user` confirmation; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `browser_close`         | close the browser and release resources; chat-only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `database_schema`       | list project databases (table/view counts) or inspect one database's tables, views, columns, primary keys, saved queries and forms; provided by the Database toolset (enabled by default, toggle in Settings ▸ Toolsets)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `database_query`        | read-only query: one SELECT/VALUES/EXPLAIN/read-only PRAGMA (`sql`) or a structured table/view query (`object` + filters/search/sort/limit/offset); write statements are rejected; results capped at 500 rows, BLOB cells as `{ blobSize }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `database_execute`      | run one write SQL statement (CREATE/ALTER/DROP/INSERT/UPDATE/DELETE/REPLACE…); shows an automatic confirmation dialog (`title`/`confirmLabel` on `ConfirmRequest`) and creates a backup via `DatabaseStore.runSql`; read-only statements are rejected (use `database_query`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### PDF attachments (drag & drop into chat)

- Dropping one or more files onto the chat drawer copies each **supported** file (any text file —
  `.md`, `.txt`, `.json`, `.log`, `.yaml`, `.yml`, … — plus PDFs, Word `.docx` and Excel
  `.xlsx`/`.xlsm`) silently into
  `<project>/files/<slug><ext>` (`copyFileToProject`) with no dialog, refreshes the file list, and
  inserts a `file:<filename>` mention per file into the chat input. Support is decided by **content**
  (`detectFileKind`) not extension: text files of any extension are accepted, binaries are accepted
  only if they are PDFs, Word documents or Excel workbooks, and other binaries are rejected.
  Unsupported files in the drop are skipped;
  if **none** of the dropped files are supported, an alert is shown and nothing is copied. Chat
  messages containing `file:<filename>` are handled by the `read_file` tool (local `pdfjs-dist` for
  `.pdf`, jszip+cheerio markdown-style text for `.docx`, raw text for any text file).
- If a file with the same name already exists in `files/` with the same size **and** SHA-256 hash,
  the existing file is reused instead of saving a new `-2` copy.
- Long files are truncated to `MAX_PDF_CHARS` with a `truncated` warning; the `read_file` `page`
  parameter (1-based) reads one page at a time — that PDF page, or a `MAX_PDF_CHARS`-sized window
  for text/Word files — and the result reports `totalPages` so the AI can page through the rest;
  scanned/image PDFs surface a clear "No text found" error.
- Renderer obtains each dropped file's path via preload `files.getPathForFile(file)` using Electron's
  `webUtils.getPathForFile` (never `File.path`).
- Drop turns share the same per-project `ChatSession`; `createSessionRegistry` in `ipc/ai.ts` owns the
  session map + confirm/stop wiring used by `ai:send`.

### Chat UI

- User chat bubbles longer than `USER_MSG_COLLAPSE_LIMIT` (400 chars) show only the head with a
  "… Show more" button; clicking toggles the full message ("Show less").
- In an assistant message, tool-call bubbles are rendered **above** the response content.
- **Tool-call lifecycle**: `tool` stream events carry a transient `status` — `receiving` (emitted
  by `ChatSession` as soon as a streamed tool call's id + name arrive), then `queued` for every
  call in the turn, `running` while each executes (tools run sequentially), and `done` with
  `ok`/`result` on completion. The renderer upserts tool-call bubbles by call id, so a bubble
  appears as "receiving…"/"queued"/"running…" and settles into the final ok/fail state; Stop or
  a stream error clears the transient status of unfinished calls. `status` is never persisted —
  historical messages only carry completed calls.
- `create_note` / `update_note` tool bubbles show a clickable `📄 <note>` pill in the header (CSS
  truncated, max-width 180px) that opens the note, whether the bubble is collapsed or expanded.
  Parsed from the tool result JSON (`{ ok, note }`) via `noteIdFromToolCall`.
- `ask_user` tool bubbles show a compact **Q&A summary** (question → answer lines) instead of raw
  JSON in the expanded result, mapping tool args (`questions`) to the tool result (`answers` by id);
  cancelled runs show a "Cancelled by user" line. Secret answers render as `••••••` (the result
  carries only the `${SECRET:<id>}` token).
- Note slugs are Unicode-safe: non-Latin scripts (e.g. Thai) keep their characters, including combining
  marks (`\p{M}`); only Latin combining accents (`\u0300-\u036f`) are stripped (see `slugify`).
- **Keyboard shortcuts:** with the cursor in the chat input box, `Cmd/Ctrl+Shift+N` starts a new chat
  and `Cmd/Ctrl+Shift+H` toggles the chat history popup (Shift-modified to avoid the default menu's
  `Cmd+N` New Window / `Cmd+H` Hide accelerators — no main-process menu changes for chat; note that
  the app _does_ install a custom application menu, `buildAppMenu()` in `src/main/index.ts`, whose
  sole purpose is removing the default Edit→Find role so the renderer owns `Cmd/Ctrl+F` for the
  markdown editor's find/replace bar); opening via the
  shortcut blurs the input, closing refocuses it. Globally, `Cmd/Ctrl+Shift+C` toggles the chat
  panel and `Cmd/Ctrl+Shift+M` toggles the module panel (mirroring the top-bar Chat / Module
  buttons; handled by a window listener in `App.tsx`, which is always mounted so both work
  regardless of which drawer view is open); they are suppressed while any dialog/modal is open (a
  `.modal-overlay` or `.module-history-backdrop` present in the DOM), and `Cmd/Ctrl+Shift+M` is a
  no-op when no project is open. The history popup is
  keyboard-navigable: `↑`/`↓` move the active selector (highlighted via `.chat-history-item.active`,
  auto-scrolled into view), mouse move re-syncs the selector to the pointer,
  `Enter` opens the selected session, `Escape` closes and refocuses the input (nav keys skipped
  while renaming). While the chat
  input is focused, `Ctrl+Home`/`Ctrl+End` scroll the chat list to top/bottom and
  `Ctrl+PageUp`/`Ctrl+PageDown` page it (Ctrl on all platforms). Platform is detected via
  `window.electron.process.platform === 'darwin'`.
- **Slash commands:** typing `/` at the start of the chat input opens a popup of built-in commands
  (`/new` → new chat, `/models` → open AI Settings) and **enabled skills** (≤10 rows). Typing filters
  (name + description); **Tab** autocompletes the command + a trailing space to type args; **Enter**
  (or a mouse click) autocompletes and runs it immediately. Skill commands send
  `Use the skill "name" (scope: …): <prompt>` so the model calls `read_skill` first (enforced by a
  system-prompt rule). Registry lives in `src/shared/slash.ts` (pure logic + tests) and
  `src/renderer/src/commands.ts` (built-ins with actions); skills are merged in via
  `buildSkillCommandList` (built-ins win over same-named skills, project scope wins over global).

### Settings dialog

Two-panel dialog (`.settings-layout` with `.settings-nav` + `.settings-pane`):

- **Storage:** shows the current project root path (read-only) + **Change…** button that opens a native
  folder picker. Selecting a new root prompts for explicit confirmation ("Move all project data…")
  before `PTNotesService.changeRootDir` moves every project dir + `.ptnotes-projects.json`, and the
  settings store persists the new root.
- **Appearance:** segmented **Light / Dark / System** color-scheme modes. Setting persists in
  `userData/app-settings.json` (main process) + renderer `localStorage` (fast startup read without
  blocking on IPC); the renderer immediately writes `document.documentElement[data-theme=…]` so CSS
  custom properties flip instantly (no FOUC). A top-bar icon-only button cycles `light → dark →
system`; every utility-process chart/diagram/infographic renderer can request the active theme
  via IPC for palette-matched PNG/SVG output.
- **AI Settings:** a set of **profiles** (each a named base URL / API key / model combination). The
  UI lets you pick the **active** profile (used by chat), create new profiles (auto id `profile-N`,
  editable name, not active), edit any profile, and delete non-active ones. The **Base URL** field
  is an editable input plus a preset dropdown of predefined endpoints (`AI_ENDPOINTS`). The **Model**
  field is an editable custom combobox: free-text `<input>` with a `Load models` button that calls
  `ai:listModels(baseUrl, apiKey)` (uses the edited profile's unsaved values) against
  `GET {baseUrl}/models`, then shows a scrollable dropdown (~10 rows) of fetched model ids filtered
  by typing; the typed value is never cleared on failure. The **PDF upload** toggle is global
  (applies to `AIConfig.uploadPdfEnabled`), rendered once outside the per-profile fields. Saving
  persists the whole `AIConfig` via `ai:saveProfiles`; the active profile is read back via
  `ai:getProfiles`. Editing a profile never changes which one is active. The AI Settings category is
  driven by store state (`settingsCategory`, opened via `openSettings('ai')`).
- **Modules:** a toggle per registered module. Disabled modules are excluded from the `start_module`
  tool description and refused by `ModuleRunManager.start`; the list comes from
  `modules:listAvailable` / `modules:setEnabled`, persisted as `disabledModules` in
  `ptnotes-settings.json`. Toggles apply immediately, no Save button.
- **Toolsets:** a table of AI tool bundles that add extra tools the LLM can call in the chat **and**
  in module subagent runs. Each toolset is listed with an enable/disable toggle and any per-toolset
  key/value config fields. Driven by IPC: `toolsets:listAvailable`, `toolsets:setEnabled(id, enabled)`,
  `toolsets:setConfig(id, key, value)`; results are applied immediately. The pane also manages
  **external MCP servers** inline (add/edit form with a stdio/HTTP transport toggle, "Test
  connection", and a live status dot) via `mcp:save` / `mcp:delete` / `mcp:test` — each configured
  server appears as its own `mcp-<serverId>` toolset row.
- **Bots:** a CRUD library of global bot identities (kept in `userData/bots.db`) — each bot has a
  display name, avatar emoji, system prompt, default model, temperature, and enabled flag. The pane
  also lets you inspect the per-project bot group-chat memory when a project is open (read-only in
  settings; edits happen in the Bots group chat panel).
- **Skills:** lists global + project skills (name, description, enabled state) with a per-skill
  enable/disable toggle and a `⋮` context menu (Edit skill, Move to Global/Project skills,
  Delete-with-confirm). Build-in skills (app-shipped, read-only) are also listed in a separate
  section with a toggle only. Create/edit happens in a modal (scope, name, description, content).
  Changes apply immediately — the chat system prompt re-renders its skills index on the next
  send. Disabled skills are excluded from the index and refused by `read_skill` (`enabled:`
  front-matter in `SKILL.md` or user override in `ptnotes-settings.json`, default enabled).
- Model downloads auto-load silently when the AI pane opens (best-effort; failures hidden until
  **Load models** is clicked).
- When the AI isn't configured (empty model, or no API key for a remote provider), the chat panel
  shows an **"AI not configured"** banner at the top with a button that opens **Settings → AI
  Settings** (`ai:getConfig` → `aiReady` check in `ChatDrawer`).

## Planner

Project schedules with hierarchical tasks, working-day date math, and parent rollups. Stored as
JSON in `<project>/planner/<slug>.json`; the whole feature is pure data — no markdown, no new deps.

### Data model

- `ScheduleTask`: `id`, `title`, `status` (`not-started` | `in-progress` | `completed` | `on-hold`),
  `owner` (comma-separated multi-value), `duration` (working days, `number|null`),
  `planStart`/`planEnd`/`actualStart`/`actualEnd`
  (`'YYYY-MM-DD'` or `null`), `percentComplete` (0–100), `note`,
  `dependsOn?: TaskLink[]` (leaf only — see
  [Planner task dependencies](#planner-task-dependencies)), `children: ScheduleTask[]`.
- `ProjectCalendar`: `weekStart`/`weekEnd` (weekday 0=Sun..6=Sat, default Mon–Fri = 1..5) +
  `holidays: string[]` — the **shared project working-day config** used for all plan math.
- Dates are stored as local `YYYY-MM-DD` strings (no timezone); the outline **No.** column is
  derived at render time (`deriveTaskNo`), never persisted. The **Plan Indicator** strip is the
  same: `planIndicator(task, today)` derives its fill from `percentComplete` + plan dates +
  today at render time and is never persisted (only its visibility is).
- `Schedule.columnVisibility` / `Schedule.columnOrder` (both optional) are per-schedule UI
  preferences: which columns are shown and their left-to-right order. `normalizeColumnOrder`
  (shared) repairs a saved order against the known keys: fixed keys first, then saved order,
  then missing keys in default order.
- `Schedule.percentBasis` (optional, `'time'` when absent) selects the parent rollup basis:
  `'time'` keeps the elapsed-span duration, `'cost'` makes a parent's `duration` the sum of its
  children's durations so nested `%Complete` weighting is effort-based.

### Rules

- **Working-day math** (`computeEndDate`/`computeDuration`): `planEnd = start + duration - 1` working
  days (start counts as day 1); weekends and `calendar.holidays` are skipped. Applies to **plan**
  dates only — actual dates are free-form and never computed.
- **Date rule** (`applyDateRule`): editing `planStart` or `duration` keeps `duration` fixed and
  recomputes `planEnd` (`start + duration - 1` working days) — but when no `duration` is assigned
  and a `planEnd` is set, a `planStart` edit keeps `planEnd` fixed and recomputes `duration`.
  Editing `planEnd` recomputes `duration`.
- **Status rules** (`deriveStatus`): `On Hold` is manual only — never auto-changed. Otherwise
  `%Complete ≤ 0` → Not Started, `< 100` → In Progress, `100` → Completed. Derived on every recompute.
- **Parent rollup** (`rollupChildren`): `planStart` = min child, `planEnd` = max child,
  `duration` = working days between them in `time` mode (the default) or the sum of the direct
  children's durations in `cost` mode, `%Complete` = duration-weighted mean (plain average when
  children have no durations), `status` = derived (on-hold preserved). `rollupScheduleTasks`
  recurses bottom-up; the editor and AI tools recompute the whole tree after every edit.
- **Estimate** (`estimatePercentComplete`): the projected root `%Complete` as of a date — a leaf
  counts as 100 when it is already 100% or its `planEnd` is on/before the estimate date, otherwise
  it keeps its user-filled value (also when `planEnd` is missing); parents and the root level use
  the same duration-weighted mean as the rollup, honouring the schedule's `percentBasis`.
  Read-only — never written back.
- **Owner** (`parseOwners`/`normalizeOwner`/`collectOwners`/`ownerStats`): `owner` is a
  comma-separated multi-value string. On apply (blur/Enter in the editor, `add_task`/`update_task`
  in the AI tools) it is normalized: split on commas, trim, drop empties, dedupe case-insensitively
  (first-seen spelling wins), rejoin with `", "`. `collectOwners(tasks)` lists the distinct owner
  names in a schedule (DFS order) for the owner picker. `ownerStats(tasks)` credits each name with
  every task it appears on (case-insensitive, first-seen spelling/order) and reports per name:
  `assigned` (all of them), `notStarted`/`inProgress`/`completed` (by status — `pending`/`on-hold`
  count toward `assigned` only), and `percentComplete` (the duration-weighted mean of the name's
  tasks' `%Complete`, same weights as `rollupChildren`). Owner is only editable on leaf tasks —
  the cell is read-only on tasks with children, and `update_task` rejects owner changes on parent
  tasks.
- **Leaf fields are manual**: title, owner, duration, plan dates, actuals, %complete, note. Parent
  plan/duration/% fields are read-only in the UI (show the rolled-up values); title/actuals/note
  and status (for on-hold) remain editable.

### Planner task dependencies

- **Links** are leaf-task-only: `dependsOn?: TaskLink[]` on the successor, each entry
  `{ id: predecessor task id, type: 'FS' | 'SS' | 'FF' | 'SF', lag: number }` with `lag` in
  working days (negative allowed). Old schedule files (no `dependsOn`) load unchanged.
- **Lag semantics** (all pure in `src/shared/planner.ts`): `FS` successor start =
  predecessor `planEnd` + lag — lag 0 is the **next working day** after it; `SS` start =
  predecessor planStart + lag (0 = same day); `FF` end = predecessor planEnd + lag (0 = same
  day); `SF` end = predecessor planStart + lag (0 = the working day before it starts).
- **Pinned fields** (`linkConstraints`): incoming FS/SS pin `planStart`, FF/SF pin `planEnd`;
  when both edges are pinned, `duration` is derived too (`computeDuration` of the two). Pinned
  fields are read-only everywhere (grid cells disabled with a tooltip naming the controlling
  predecessor, `applyDateRule` takes the constraints and re-anchors the free edge on the pinned
  one, Gantt edge drags / whole-bar moves are blocked with the same tooltip). Free edges keep
  manual editing semantics: a pinned start recomputes the free `planEnd` from `duration` (or
  recomputes `duration` from the kept end when `duration` is unset); a pinned end recomputes
  `duration` from the manual start.
- **Recompute** (`applyDependencies(tasks, calendar)`): runs BEFORE the parent rollup in every
  mutation path (editor `commit()` — stale links cleaned by `stripInvalidLinks` first — chat
  tools via `dependencyAwareRollup`, and `rerollSchedules` after a calendar change). It is a
  topological pass over the leaf-link graph (chained links resolve through freshly computed
  predecessor dates) and then `rollupScheduleTasks` rolls parents up. Start-fixing links set
  `planStart` to the max candidate; end-fixing links set `planEnd`; both-pinned derives
  `duration` (start > end is a violation); an inverted manual start under a pinned end is
  repaired; unusable links (missing or parent predecessor, predecessor without the needed
  date) are skipped and reported as violations; a cycle leaves the tree unchanged. All of
  this happens inside one undo step.
- **Validation** (`validateLinks` / `detectCycle` / `eligibleLinkTargets`): dangling refs,
  self/duplicate links, non-leaf participants, ancestor links; cycles reported per task
  (`applyDependencies` returns violations). The dependency editor (hidden-by-default **Deps**
  grid column) offers predecessors via `eligibleLinkTargets` (leaves outside the task's
  ancestor/descendant chain) and validates before applying. Deleting a task strips links that
  point at it (`removeTaskLinks`); a leaf that gains/loses children loses its invalid links.
- **Chat tools**: `add_task`/`update_task` accept `dependsOn`
  (`{ predecessor, type?, lag? }[]`, `"predecessor"` matched like other task references; `[]`
  clears). Edits of pinned fields are rejected with explanatory errors. Excel export renders a
  **Dependencies** column (`1.2 FS+1, 1.3 SS`). The Gantt draws **FS/SS/FF/SF arrows** between
  linked bars (SVG overlay inside the body, measured positions; tooltip shows
  `predNo type±lag → succNo`) and the bar popup lists predecessors.

### Editor (PlannerEditor)

- Grid with columns: **Plan Indicator · No. · Title · Status · Owner · Duration · Plan Start ·
  Plan End · Actual Start · Actual End · %Complete · Note · Deps** (Dependencies hidden by
  default), plus per-row actions (add subtask,
  add sibling, delete — deleting a parent requires a child-confirmation modal).
- **Plan Indicator**: a 5px color strip rendered before the No. column (sticky with it), computed
  per row by `planIndicator(task, today)` — green when `%Complete = 100`; yellow when `< 100` and
  today is within the plan window (between `planStart` and `planEnd`, inclusive); red when `< 100`
  and today > `planEnd`; not filled when `< 100` and today < `planStart` (or no plan dates at all;
  a single missing date falls back to the other date's rule). Shown by default, hideable in the
  View-columns dialog like any other column; the No./Title sticky offsets shift by its width when
  it is visible.
- **Owner picker**: focusing the Owner cell (leaf tasks only) opens a checkbox popup listing
  the distinct owners of the current schedule (`collectOwners`); clicking a row (checkbox or
  name) adds/removes that name (case-insensitive match, list order preserved) and free text is
  still allowed — the value is normalized on blur/Enter.
- Single source of truth is the store's `scheduleContent`; every edit recomputes the tree and
  auto-saves ~800ms debounced (flushed on unmount). Calendar button opens `CalendarModal` (week
  selects + holiday date list with add/remove).
- **Undo/redo**: toolbar Undo/Redo buttons plus `⌘Z` / `⇧⌘Z` (on Windows/Linux `Ctrl+Z` /
  `Ctrl+Shift+Z` or `Ctrl+Y`). History lives in the zustand store as per-schedule stacks
  (`plannerUndo` / `plannerRedo` keyed by schedule id, capped at 100 entries, pruned on delete).
  Discrete actions (add/delete/move/status/date/columns) record a deep-cloned pre-edit snapshot
  immediately in `commit()`. Text/number fields (title, owner, duration, %complete, note) capture
  the pre-edit snapshot on **focus** and record it as a single undo step when the field **loses
  focus**, so a typing session undoes once instead of per character. Undo/redo restore the snapshot
  into `scheduleContent`, cancel any pending autosave, and debounce-save the restored state.
  Keyboard interception is done in the **main process** via `before-input-event` (the app menu's
  `undo`/`redo` roles swallow `⌘Z` before the renderer sees it), gated by a `planner:set-edit-active`
  flag the editor updates from `focusin`/`focusout` — so the markdown editor, chat input, and native
  text fields keep their own undo behavior.
- Sidebar tab (`mdiChartTimeline`) → PlannerPanel (schedule list) → PlannerEditor (keyed by
  `activeScheduleId`); an empty-state "New Schedule" flow otherwise.
- **No. and Title are always visible**: both columns are always rendered (row/header/`colTemplate`
  guards removed) and are checked + disabled in the column modal (`disabledKeys`), so the grid
  always has a stable identity + label to anchor the Gantt view.
- **Column reordering**: the View-columns dialog reorders the movable columns — click a row to
  select it, then use the shared up/down buttons in the dialog footer (Plan Indicator, No., and
  Title are pinned at the front and cannot be selected or moved — `fixedKeys`); the checkbox
  itself toggles visibility. The order is per-schedule state initialized from `columnOrder` via
  `normalizeColumnOrder` and persisted with `columnVisibility` on dialog close (one undo step).
  The grid template, header, and rows all derive from the same ordered key list. A **Reset**
  button in the dialog restores the default visibility and order.
- **Estimate %Completed**: toolbar button (between the move group and the View-columns group,
  separated by a divider; works in both views) opens a read-only modal showing the current root
  `%Complete`, an estimate date picker (default today), and the live-computed estimated
  `%Complete` for that date via `estimatePercentComplete`; both values are shown to two decimals.
- **Percent basis**: segmented **Time / Cost** control (clock / dollar icons, immediately right of
  the Estimate button; works in both views) switches the per-schedule rollup basis between **Time** (parent
  `duration` = date span, default) and **Cost** (parent `duration` = sum of children,
  effort-based nested `%Complete` weighting). The choice is stored in
  `Schedule.percentBasis`, re-rolls the tree immediately, and participates in undo/redo and
  snapshots.
- **Resources**: toolbar button (`mdiAccountGroup`, immediately left of the Estimate button;
  works in both views) opens a modal with a scrollable grid of per-owner workload from
  `ownerStats` — columns **Name · Assigned · Not Started · In Progress · Completed · %Completed**
  (sticky header, `max-height: 60vh`). Shows an empty-state hint when no owners are assigned.
- **Export to Excel**: toolbar button (`mdiFileExcelOutline`, after a divider; disabled when the
  schedule has no tasks) opens `PlannerExportModal` — a **planner date** picker (default today),
  a **progress line** choice (Progress only / Progress + plan), and a **Gantt chart** choice
  (None / Day / Week, default Day). Export sends the visible columns/rows plus
  `progressDate` / `progressMode` / `planPercent` (the `estimatePercentComplete` projection for
  the planner date, `null` in percent-only mode) / `ganttMode` / `percentBasis` over
  `planner:exportExcel`; the main process writes the workbook in
  `src/main/planner/exportXlsx.ts` (ExcelJS) to a user-chosen path via a native save dialog.
  Sheet layout: column-C title block (C2 schedule
  name Calibri 14 bold, C3 `Date: <min plan start> - <max plan end>`, C4 `Progress date:
<planner date>`, C5 `Progress: N%` or `Progress: N% (plan M%)`, rows 3–5 Calibri 12); the
  table from row 8 (visible columns in order, uppercased header, depth-indented titles,
  bold rows with children, root-with-children rows Blue Accent 5 Lighter 60%, status accent
  fills, `dd-mmm-yyyy` dates, `%`-suffixed numbers — parent % cells are live
  duration-weighted-mean formulas over their direct children; in `cost` mode the exported
  Duration cells already hold the summed values, and the numeric rollup is written when the
  Duration column is hidden); 2.33-wide margin columns;
  Calibri 11 + thin white borders swept across the whole styled area (the sweep stops at the
  table's right margin column when no Gantt is exported). Gantt (when enabled) starts two
  columns right of the table: **day** mode = one 2.6-wide column per day (min planStart − 7
  to max planEnd + 7, planner date ± 7 when no dates) with month band / weekday letter /
  day-of-month rows, non-working-day shading, the planner-date column tinted light red, a
  merged "PLAN" banner, and per-task bars over planStart..planEnd (Accent 5 for parents,
  lighter for leaves); **week** mode = one column per week at the same 2.6 width as a day
  column (weeks run from the calendar's `weekStart`, range snapped to week boundaries) with
  month band (month of the week's first day), a `W1`/`W2`/… row whose number resets to `W1`
  at each new month, a first day-of-month row, the planner-date week tinted light red, and
  bars filling the weeks a task's plan range overlaps (no non-working shading).

### Gantt view (GanttChart)

- Bottom status bar with a segmented **Grid View** / **Gantt Chart View** toggle. The view is
  component-local state (session-only — resets to Grid on schedule change); switching carries the
  scroll position between the grid and the Gantt body and clears that schedule's undo/redo history
  (`plannerClearHistory`). In Gantt mode the toolbar's add/delete/copy/indent/move, columns, and
  calendar buttons are disabled, and a day-width zoom slider (16–32 px, step 4) appears in the
  status bar.
- `GanttChart` renders the task tree itself (recursive `renderTree`, deriving No. numbering and
  honoring the shared `collapsed` set — consistent with the table view). The timeline
  (`buildTimeline`) auto-fits min `planStart` → max `planEnd` (+7-day padding, fallback today) and
  is rebuilt only when tasks change. Fixed left columns: collapse toggle (28px) + No. (46px) +
  Title (220px), indented by depth. Header: month band + a floating "current month" label that
  follows horizontal scroll, and a day axis (weekday + day number) where non-working days
  (`isWorkingDay`) are shaded gray and today is highlighted.
- **Bars**: leaves are draggable, parents are not (distinct color + `v───v` end arrows). Leaf bars
  expose left/right edge handles; pointer drags snap to whole days (`clampDelta` keeps the bar in
  the timeline and start ≤ end), preview locally in `drag` state (the store is untouched until
  release), and commit once on release with a non-zero delta via
  `onResize(id, start, end, mode)`:
  - `start` — sets `planStart`, keeps `planEnd` fixed, recomputes `duration` (deliberately **not**
    `applyDateRule`, which would preserve duration);
  - `end` — sets `planEnd`, keeps `planStart` fixed, recomputes `duration`;
  - `move` — shifts both dates by the same day delta (duration preserved).
- **Bar popup**: right-click any bar (parent or leaf) for No., Title, Plan Start, Plan End, and
  Duration (working days); closes on outside click / Escape / close button. Leaves with dates get
  a **Clear Plan** action (`planStart`/`planEnd` → null).
- **Day-cell click**: for date-less leaves, clicking a day cell sets `planStart` to that day and
  `planEnd = computeEndDate(date, duration, calendar)` (duration defaults to 1); settable cells
  show a hover hint, and date-less leaf titles are dimmed.
- All Gantt edits route through the editor's `editTask`/`commit`, so rollup, undo/redo, and
  debounce autosave behave exactly as in the table view.

### Planner snapshots

Automatic per-schedule file history (phase 1 covers planner schedules; notes may reuse the same
helpers later).

- **Storage**: `<project>/.data/snapshots/planner/<scheduleId>/<YYYYMMDDTHHMMSSmmmZ>-<hash16>.json`
  (UTC stamp, Windows-safe, sorts lexicographically = chronologically; `hash16` = first 16 hex of
  the sha256 of the **canonical** schedule JSON — the schedule minus `updatedAt`, which is stamped
  on every save, so a no-op save never hashes as new) + `tags.json` (map of filename →
  `{ tag, taggedAt }`; corrupt/missing tolerated as empty). Snapshot dirs are keyed by slug and
  **move with the schedule on rename** (tags included); schedule delete removes the dir.
- **Capture**: inside `writeSchedule` (so every mutation path — UI save, AI tools, re-rolls,
  create, duplicate — is covered) under the per-project planner lock. Skipped when the newest
  snapshot's filename hash matches (dedup survives restarts); snapshot failure never fails the
  save. Capture timestamps are kept **strictly increasing** per snapshot dir (a same-millisecond
  capture bumps past the newest existing ts) so the minute-bucket prune can never treat the
  later-written (e.g. revert) capture as the duplicate on a readdir-order tie.
  Pruning runs after each capture — no background timers.
- **Retention** (GFS cascade, `planSnapshotPrune` in `src/shared/snapshots.ts`, newest-per-bucket):
  1/minute for 10 min → 1/hour for 24 h → 1/day for 7 days → 1/week for 30 days; anything older
  than 30 days is purged. Identical content also collapses to its newest instance (reverting to an
  earlier state A → B → A never keeps two snapshots with the same hash — the newest one mirrors the
  live content). **Tagged snapshots are exempt** (the `tags.json` entry is the source of truth)
  until explicitly deleted via `snapshots:delete`.
- **Restore** (`restoreSnapshot`): writes the restored content through the locked save path, then
  captures the overwritten content forced + nudged one minute back — in that order each side lands
  in its own retention bucket and no same-hash duplicate pair exists at prune time, so a restore is
  always reversible. The snapshot is written back with the current schedule id and a fresh
  `updatedAt`.
- **UI**: history icon per schedule row (and a schedule context-menu entry) opens
  `PlannerSnapshotsModal` — chronological list (timestamp, tag badge, hash, size), click to preview
  top-level tasks, inline tag edit, restore, and delete-with-confirm.

## Database workspace

Per-project SQLite databases managed from the **Data** tab.

- **Storage:** `<project>/database/<slug>.db` (multiple databases per project). Reserved internal tables `_ptnotes_queries` and `_ptnotes_forms_v1` store saved queries and form layouts (`{ version, page: { width, height }, elements[] }` in 8 px cells; forms bind one fixed table, and legacy `_ptnotes_forms` data is ignored/cleared); identifiers starting with `sqlite_`/`_ptnotes_` are rejected (`validateDatabaseId` / `validateDatabaseIdentifier`). Every operation opens the DB for a single call and closes it right after, in `DELETE` journal mode, so no `-wal`/`-shm` sidecar or handle survives a call. All SQL runs in the isolated `database-worker` process (spawned via `Host.spawnWorker`) (`src/main/database/executor.ts`, in-process fallback in plain-Node tests) under an authorizer that denies ATTACH/DETACH, virtual tables, `load_extension`/file functions, write PRAGMAs and internal tables.
- **Backups:** every schema mutation (`alterTable`, `deleteTable`, `saveView`, `deleteView`) and write statement (`runSql`) first copies the file to `<project>/database/.backups/<slug>/<UTC stamp>-<label>.db`, pruning to the newest 10 (`DATABASE_MAX_BACKUPS`). Query/form metadata saves do not create backups. The backups dialog lists backups newest-first (`parseDatabaseBackupFilename`), creates manual backups, deletes one, and restores after confirmation — restore validates the SQLite header, captures a `pre-restore` backup first, then replaces the file and reloads the workspace, so a restore is reversible. Renaming a database moves its backups folder; deleting it removes the backups.
- **Pure helpers** (`src/shared/database.ts`): identifier validation/quoting, statement classification (`isPotentiallyWriteSql`, `normalizeSqlStatement`), schema/view SQL builders, filter/search/sort/pagination query builder, row-key resolution (`rowKeyUsesRowid` / `buildRowKeyWhere`), blob read SQL (`buildBlobReadSql`), backup filename codec (`validateDatabaseBackupFilename` / `parseDatabaseBackupFilename`), and `friendlyDatabaseError`. Form layout normalization, geometry/fixed sizes, binding rules, option-source parsing/reconciliation, dependency graph/cycle detection, validation and Tab order live in `src/shared/databaseForms.ts`, along with the Frame container tree: a Frame is the only container (Frames cannot nest), its `children` use coordinates relative to the Frame's top-left in 8 px cells, and tree helpers (`formElementLocations`, `updateFormElement`, `insertFormElement`, `removeFormElement`, `moveFormElement`, `reorderFormElement`, `reorderFormElementRelative`, `setFormElementPosition`, `reparentFormElement`, `duplicateFormElement`) traverse and mutate the tree while preserving absolute positions on reparent, converting coordinates between page and Frame bounds, and duplicating subtrees with fresh ids. Deleting a Frame removes its children; undo restores the whole subtree.
- **Store & sync:** `DatabaseStore` (`src/main/database/store.ts`) wraps worker ops and file operations; `useDatabaseStore` keeps databases, schema, grid query, console SQL, saved queries and forms. External writers — chat/module `database_execute` tool completion — call `refreshAfterExternalWrite()` when the Data tab is loaded for that project, refreshing the database list, schema/object list, forms/queries and the open table's rows.
- **UI:** `DatabasePanel` (database picker dropdown with a ••• actions menu for New/Rename/Delete/Backup & Restore, collapsible sidebar Tables/Views/Forms/Saved Queries sections with add buttons and right-click context menus — including **Rename form**, which updates only the form name via `database:renameForm` without touching its layout) + `DatabaseWorkspace` (grid with search, per-column `contains` filters, sort, paging, row add, click/Cmd/Ctrl/Shift row selection, double-click row edit, clickable BLOB cells, Edit/Delete table & view actions) + `DatabaseSqlConsole` (one statement per run; `⌘/Ctrl+Enter` or Run executes the selected text when there is a selection, otherwise the whole editor, `⌘/Ctrl+S` saves the loaded query in place or opens Save, saved-query dropdown, write status shows “backup saved”) + `DatabaseFormRunner` (Design/Use host and validation gate) with `DatabaseFormDesigner` (three-pane visual grid designer with per-pane minimize/restore persisted in `localStorage`, autosave, undo/redo, palette, properties, SQL preview, and a planner-sized stage toolbar; Frames are containers — placing a control inside a Frame makes it a child with Frame-relative coordinates, canvas drag-and-drop and the Elements pane reparent into/out of Frames, layer commands act on siblings only, Frames cannot shrink below their children and deleting a Frame deletes its contents) and `DatabaseFormUse` (planner-sized icon action toolbar for First/Previous/Next/Last plus New/Save/Delete/Revert, 1:1 fixed page runtime with typed bound controls, static/Yes/No/SQL options, dependent reload/retry, unknown-value preservation, dirty navigation prompts, 1:1 page scrolling and form-only Tab trapping). Missing/drifted tables or columns are reported by validation; table renames update bound form object names. Database dropdowns (database picker, column type, boolean NULL/Yes/No, saved queries, form properties) share `DropdownSelect`, the kanban-style text-field trigger with a floating option menu.
- **Grid layout:** both the table/view grid and the SQL result grid use drag-to-resize columns (`useColumnWidths`, `ColumnResizer`), with a double-click reset, a 64 px minimum, and horizontal scrolling once the columns exceed the panel width. Table/view widths persist per project + database + object in `localStorage`; SQL result widths reset for each executed result. Table rows are selected with click (single), Cmd/Ctrl-click (toggle) and Shift-click (range); the Add/Edit/Delete icon buttons sit to the right of the search box, where Edit requires exactly one selected row and Delete requires at least one (multi-row delete asks for confirmation). SQL results page client-side at 100 rows per page over the up-to-500 rows returned for the statement.
- **BLOB preview:** clicking a BLOB cell opens `DatabaseBlobModal`, which calls `database:readBlob` with the object/column/row key. Images (PNG/JPEG/GIF/WebP/BMP/ICO/SVG) up to 2 MB render from a base64 data URL; printable UTF-8 text up to 64 KB renders in a `<pre>`; other data shows a hex dump of the first 256 bytes. Over-cap values report truncation; missing rows/columns and non-binary values return friendly errors.
- **Shortcuts:** `⌘/Ctrl+Shift+D` switches to the Data tab (ignored while a modal/overlay is open), the command palette has **Switch to Data** / **Switch to Files**, SQL console uses `⌘/Ctrl+Enter` / `⌘/Ctrl+S`, and modals (including backups and BLOB preview) close on `Esc`.
- **AI/MCP:** the **Database** toolset (enabled by default) and built-in MCP **Database** category (default off) expose `database_schema`, `database_query`, `database_execute` (see [Tools](#tools-27-built-in--3-database-toolset--12-browser--42-total) and [Built-in MCP server](#built-in-mcp-server)). Writes require confirmation (MCP elicitation for remote clients) and auto-backup through `DatabaseStore.runSql`.

## Bots group chat

Multi-bot group conversations with identities, roles, memories and background task execution.

### Data & storage

- **Bot library** (global): `BotProfile { id (slug, used in @mentions), name, role, persona, profileId?, model?, createdAt, updatedAt }` in `userData/bots.db` (SQLite via the `node:sqlite` builtin — no npm dependency, nothing for users to install). A bot optionally picks an AI profile (`profileId`) and/or a model override; resolution happens in `AIConfigStore.loadResolved` so the API key never leaves the config store (the persisted `ModuleRun` records `profileId`/`modelOverride`, never the key).
- **Per project**: `<project>/.data/bots/groupchat.db` (SQLite via `node:sqlite`, **opened for a single call and closed right after it** in `DELETE` journal mode — no handle, lock or `-wal`/`-shm` sidecar survives a call, so a cloud drive can sync the file) with tables `group_chats` (roster JSON capped at `MAX_GROUP_BOTS` = 8, `leader_bot_id`, `summary`, `summarized_up_to_seq`, `memorized_up_to_seq`), `group_messages` (monotonic per-group `seq`, sender kind/bot id/name/role, `is_leader`, `task_id`), `bot_memories` (per (bot, project), capped 50), `bot_task_queue` (single-flight state). Reads and cleanups run only when the DB already exists, so they never stamp an empty `groupchat.db` into a project that never used bots. Per-group AI traces append to `<project>/.data/bots/<groupId>.trace.jsonl` (same JSONL shape as chat traces; readable in the trace viewer as kind `bots`). All of it moves with the project root (`changeRoot` only swaps the root — nothing is held open).

### Routing rules (pure in `src/shared/bots.ts`)

- Untagged user message → the **leader** takes it (answer directly and/or assign by tagging). `@bot-id` in the user message → that bot responds directly (multiple tags = sequential turns).
- Tag policies per bot turn: `free` (leader/user-initiated) — its `@` tags always trigger the tagged bots (normal assignment); `relay` (a bot tagged by another bot) — answers **without tagging back**, its tags trigger only by consuming the single per-message **relay budget** (one explicit bot→bot→bot chain); `none` (deeper turns / task reports) — tags are display-only. Hard cap: **16 bot turns per user message** — when the cap stops further replies, a system notice is posted to the group. These rules are enforced by the orchestrator via `planTagTriggers`, never left to prompts alone.
- Group members are resolved live at send time; a deleted bot drops out of the roster, and a missing leader falls back to the first remaining member.

### Turn engine (`GroupChatManager` / `GroupSession` in `src/main/bots/orchestrator.ts`)

- Inbound work is a **serialized per-group job queue** (user messages never interrupt an in-flight turn; each `bots:send` resolves when its whole orchestration settles). Bot turns are **non-streamed completions with no tools**; `<think>` reasoning is stripped, never stored or rendered. The system prompt is built per turn: identity/role/persona, group roster (leader badge), no-tools + tagging rules, memory section, rolling-summary section, current date.
- **Assignments**: a bot that takes on real work ends its reply with an ```assign fenced block (JSON `{title, task}`; a plain `ASSIGN:` line is accepted as fallback) — `parseBotReply` strips the block from the visible chat message and hands `{title, task}` to the task layer. The transcript given to each bot is plain-text dialogue lines (`You: …`, `[Name (role)]: …`, `[system] …`) covering everything after the summary point.

### Background tasks (hidden `bot-task` module)

- `createBotTaskModule` registers `id: 'bot-task'`, `hidden: true` (excluded from `ModuleRegistry.list()` → invisible to Settings ▸ Modules, `start_module` listings and the Modules panel) with base tools + `start_module`/`wait_modules` (a task can orchestrate sub-modules) and `maxIterations: 60`. Runs are started through the normal `ModuleRunManager.start(...)` with `{ botId, groupId, profileId, modelOverride }`; the run persists as usual under `.data/modules/` and carries `expectResult` = "a concise report…".
- **Single-flight per bot**: the orchestrator keeps the queue in `bot_task_queue`; a bot with a running task gets new assignments queued (system line "⏳ … queued task … (position N)"); on completion (`handleModuleEvent` observing terminal bot-task events, deduped) the bot posts a **result report** in the chat (an AI turn fed with the run's `result`/`summary`/`error`; fallback to the raw result on AI failure) and the next queued task starts. Rows left `running` by a crash/quit are dropped on the next `listGroups`.
- **`ask_user` bridge (bot tasks)**: bot-task runs get a `BotAskHandler` injected (`ModuleRunnerOptions.ask` — a function only, never persisted), so `ask_user` is offered to bot tasks while staying excluded from all other module runs. The bridge (`GroupChatManager.handleBotAsk`) rejects `secret` questions up-front, posts the question as a **bot message** plus an interactive **ask message** (`senderKind: 'ask'`, `GroupAskPayload` JSON in the message content — no DB schema change), registers a pending ask keyed by message id and waits **with no timeout**; the group chat is the UI (interactive user-style bubble with Cancel/Confirm, radios/checkboxes/free text). `bots:askResponse` → `resolveBotAsk` persists `answered`/`cancelled` (+ answers, secrets masked as `••••••`), broadcasts the upsert and resolves the run's tool result, which continues the task. Cancellation paths (message marked `cancelled`, promise resolved, run unblocked): terminal module event for the run (`modules:stop`), `closeAll()`, `bots:deleteGroup` → `cancelAsksForGroup`, and `clearGroupHistory` (whose suppressed runs never reach the terminal-event path, so asks are cancelled there directly). On restart, `bots:listGroups` → `reconcileAsks` cancels stale `pending` ask rows (live pending asks exempt via `keepIds`). Stop-button `bots:stop` intentionally leaves pending asks waiting.
- Tasks surface in the **Bot Tasks** panel only (`rightView: 'botTasks'`, opened from the group chat header; back button returns to the chat) — same card/trace/transcript UI as Modules. The Modules panel filters `bot-task` out and `clearHistory` never deletes those runs.

### Summarization & memory

- After each user message's orchestration, if the un-summarized context exceeds **8k chars**, the **leader** produces (non-streamed, never displayed) a rolling summary that merges the previous one with everything except the last 6 messages; it is stored as `{summary, summarizedUpToSeq}` on the group and injected into every bot's system prompt. A `summary` event is broadcast (the UI ignores it — the full log always stays visible).
- In the same cycle, memory consolidation runs per involved bot once the un-memorized context (messages after the group's `memorizedUpToSeq` cursor) exceeds **`MEMORY_THRESHOLD_CHARS` = 4k** — decoupled from the 8k summary threshold so task-completion reports reach memory within a few rounds. Each bot runs a **consolidation** completion: the model is given its current memory plus the last 40 messages and returns the **complete updated memory** as a JSON array (max 10) — keeping still-true facts, dropping outdated ones (resolved tasks/issues, superseded decisions) and adding new durable facts, and is explicitly told never to record group membership, bot roles or the leader (the roster is already in every prompt). `saveMemories` replaces the bot's list (deduped case-insensitively via `mergeMemoryEntries`, capped 50); an empty `[]` answer is ignored while entries exist so a glitch can never wipe memory (removal is manual, Settings ▸ Bots). After the round, `memorizedUpToSeq` advances to the latest message seq (best-effort: extraction failures are swallowed and retried next round). Memories are injected as "YOUR MEMORY" in the bot's system prompt and are viewable/forgettable per project in Settings ▸ Bots.

### UI (`GroupChatPanel.tsx`)

- Third drawer view (`rightView: 'chat' | 'bots' | 'modules' | 'botTasks'`, top-bar toggle, `⌘⇧G`): group header (title, Tasks/New/settings/trace buttons, group-history popover with open/rename/trace/delete), roster chips, message list (user bubbles right-aligned; bot messages with colored initial avatar, name, role badge, leader badge, timestamp `HH:MM` today / `MMM D, HH:MM` otherwise; system notices as centered pills), "**\<name\>** is typing…" indicator on `turn-start`, `@` mention popup fed by the group's bots in the composer, Send/Stop. `@bot-id` mentions in messages render as highlighted chips showing `@Name` (per-bot color in markdown messages via `linkifyBotMentions` → `mention:` links handled by `MarkdownContent`; translucent chips in user bubbles via `splitMentionSegments`; fenced code blocks untouched). Store slices: per-project `botGroups`/`activeBotGroupId`, per-group `botGroupMessages`/`botGroupBusy`/`botTyping`; events are applied via `applyBotGroupEvent` (message upsert by id).
- Bot management lives in Settings ▸ Bots (`BotsSettingsPane`): library list (edit = inline form with name/role/persona/profile/model), two-step delete, and a per-project memory viewer for the selected bot.

## Scheduled jobs

Scheduled background AI jobs: the user defines a job (title, day-of-week set, time rule, execution condition, prompt, preferred response language, **scope**) and a minute-tick scheduler in the main process fires tool-capable background AI runs when due. Jobs are either **project-scoped** (run in one project) or **global** (run the same prompt in every project, then summarize all results into one notification — see [Global scope](#global-scope)).

### Data & storage

- **Per project**: `<project>/.data/jobs/jobs.db` (SQLite via `node:sqlite`, **opened for a single call and closed right after it** in `DELETE` journal mode — no handle, lock or `-wal`/`-shm` sidecar survives a call, so a cloud drive can sync the file) with tables `jobs` (id UUID, title, enabled, days JSON — JS `getDay()` values defaulting to all seven, time_rule JSON, condition `exact`/`next`, prompt, language, `scope` `project`/`global` defaulting to `project`, next_run_at, last_run_at, timestamps) and `job_runs` (run_id, job_id, title snapshot, started_at/finished_at, status `running`/`done`/`failed`/`cancelled`, notice, error; indexed by started_at). Reads and cleanups run only when the DB already exists, so the per-minute `listJobs` poll never stamps an empty `jobs.db` into a project that never had a job. Per-run AI traces append to `<project>/.data/jobs/traces/<runId>.trace.jsonl` (same JSONL shape as chat/bot traces, recorded as kind `module`). Runs left `running` by a crash are reconciled to `cancelled` on the next `jobs:list`. Deleting a job removes its run rows **and** its trace files (`deleteJobWithTraces`).
- **Global**: global-scope jobs live in the root-level DB `<root>/.data/jobs/jobs.db`, addressed by the sentinel key `GLOBAL_PROJECT_KEY = ''` (`JobsStore.jobsDir('')` resolves there). `saveJob` enforces scope/key consistency (a `global` job must be saved under `''`, a `project` job under a non-empty key); updating without a `scope` keeps the stored scope. Changing a job's scope is a **recreate, not an update**: `moveJobScope(src, dest, id, input)` creates a new job (fresh id, fresh run history) in the destination DB, then deletes the old job with its run rows and trace files — create-first, so a failed delete can never lose the job.
- All job/run persistence goes through `JobsStore` (`src/main/jobs/db.ts`) — never write the DB elsewhere. `changeRoot` only swaps the root: no DB handle is ever held between calls.

### Schedule math (pure in `src/shared/scheduleJobs.ts`)

- Time rules: `hourly` (every hour from HH to HH at MM), `every30` (… at 00/30), `every10` (… at 00/10/20/30/40/50), `list` (specific `HH:MM` times). `ruleMinutes` expands a rule into minutes-of-day (0..1439); `sanitizeTimeRule` normalizes untrusted shapes (clamped hours/minutes, deduped/validated time strings).
- **Execution conditions**: `exact` — the current wall-clock minute must sit within the **+2 minutes AFTER a scheduled minute** of an allowed day (a 18:00 slot fires only in 18:00–18:02, never before) AND the previous run must be older than the **3-minute dedupe window** (a late tick still fires, but only once) — this is the default; `next` — the pre-computed `nextRunAt` fires once `now >= nextRunAt`; `computeNextRunAt` recomputes the next allowed slot strictly after launch time and persists it BEFORE the run starts (so the overlay shows a fresh "next execute" and the tick can't double-fire), and `setLastRun` keeps that stored value unless explicitly overridden (COALESCE).
- Retention: `planJobPrune` returns run ids older than 30 days; both their `job_runs` rows and trace files are purged at most once per project per day on the tick. `**NO RESPONSE**` is the exact final-answer marker that suppresses the notification.

### Scheduler (`src/main/jobs/scheduler.ts`) + runner (`src/main/jobs/runner.ts`)

- `JobScheduler` starts in `app.whenReady()` with a first tick aligned to the next minute boundary (:00s), then a 60 s interval. Each tick lists project root directories, and per-project work is serialized via an inflight promise map (same pattern as the per-project locks). A job never runs twice concurrently (per `project/jobId` single-flight map); launched runs are awaited (`drain`) so ticks stay deterministic.
- Every run is recorded in `job_runs` at launch; `Execute now` skips the time-wise due check but shares the same single-flight guard.
- `ScheduleJobRunner` uses the **default AI profile** (`configStore.load()`) and runs a non-streamed agentic loop (≤ 8 tool turns) with `start_module` + `wait_modules` tools built like the main chat's module tools (with the settings' disabled-modules list applied). The system prompt carries the project name, current local date/time, the job's schedule days, a module-usage guard ("modules are not tools — run one via `start_module` with its id, then `wait_modules` with the returned runId; never call a module id as a tool name"), the preferred response language (blank = English), and the `**NO RESPONSE**` instruction ("this is NOT a chat… reply exactly **NO RESPONSE** when nothing is worth reporting"); the user message is the job prompt. Abort on app quit (`AbortController` shared with `will-quit`).
- A run's final answer (unless `**NO RESPONSE**`) becomes a `notify` event; run history/notification text lands in `job_runs` and the raw exchange in the trace file, so traces stay **separate from chat/groups/modules**.

### Global scope

- The tick always runs an extra pass for the sentinel key `''` after the per-project passes (a `listProjects` failure no longer aborts the tick — it degrades to "no projects" so global jobs still fire). `runnerFor('')` returns a `GlobalJobRunner` (`src/main/jobs/globalRunner.ts`) instead of a `ScheduleJobRunner`.
- `GlobalJobRunner` fans the job prompt out to **every project** by reusing `ScheduleJobRunner` per project with a worker pool capped at **3 concurrent** runs. Each per-project execution is recorded as its own `job_runs` row (title `<job title> · <project>`) **and** its own trace file, both in the root-level jobs DB (children pass `traceProject: GLOBAL_PROJECT_KEY` to the runner).
- After the fan-out, one non-streamed summarizer call (same default profile, honors the job's language) merges all per-project answers into a single notification; per-project sections are capped at 4000 chars and failures are included as `(run failed: …)` sections. With a single project the child answer is passed through verbatim (no summarizer call). If **all** projects fail, the parent run is `failed` (no summary, no notification); a partial failure still summarizes. The parent run's trace records the orchestration: system prompt, job prompt, one `run-project` tool entry per child, then the summarizer exchange.
- The `**NO RESPONSE**` rule applies to the final summary, not the individual child answers.

### Notifications & UI

- `notify` events broadcast to all windows with `webContents.send('jobs:event', …)`; a window that isn't focused also gets `flashFrame(true)` (Windows taskbar flash / macOS dock bounce) and `focus` clears it. Notifications **stack** bottom-right (`JobNotifications.tsx`): one frosted block per run with job title, project label (project name, or "All projects" for global runs via `projectLabel`), time, full text, and its own ✕ close — live events never replace each other, older ones remain until manually closed.
- The vtab strip gains an **alarm** button above the Calendar button (always enabled — global jobs are manageable without an open project); it opens `ScheduleJobsOverlay`: toolbar (New job / Delete with confirm / Enable-Disable / Execute now) on top of a two-pane body — job list on the left, detail form on the right; the detail edits the selected job or, with nothing selected, shows a **new job** form. The list is grouped into **This project** (only with an active project) and **Global (all projects)** sections; every mutation (save/enable/delete/run-now/runs/trace) routes to the job's scope key (`''` for global). Detail fields: title, **Run in** scope selector (This project / All projects — project scope disabled without an active project, new jobs default to the active scope; changing it while editing an existing job prompts a confirmation on save — the job is recreated in the new scope and the old one deleted with its run history and AI traces, cancel returns to the editor with the draft kept), enabled switch, day-of-week checkboxes (all default), time rule select (4 kinds with from/to-hour and minute/list inputs), execution-condition radio (exact ±2 min default vs next-run), prompt textarea, preferred response language (blank = English placeholder). In edit mode, Last executed / Next execute show as read-only info (last from `lastRunAt`, next only meaningful for `next`-condition jobs).
- Notification bodies render as **markdown** via `MarkdownContent` (same renderer as chat).
- `ScheduleJobEvent` and all job types live in `src/shared/types.ts` re-exports; the scheduler/workers never depend on the renderer.

## Built-in MCP server

PTNotes can expose its project data to external MCP clients (Claude Desktop, Cursor, …). This is the server-side counterpart of the Toolsets pane; it is **disabled by default** and managed in Settings ▸ MCP Server.

- **Host** (`src/main/mcp/server.ts`): a `node:http` server wrapping the SDK's `StreamableHTTPServerTransport` at `/mcp` in stateful mode (one `Server` per session). It binds to **127.0.0.1** by default and validates a loopback `Host` header to block DNS rebinding. The user may explicitly opt into `listenOnAllInterfaces`, which binds to **0.0.0.0** and accepts arbitrary `Host` headers for clients on a trusted network. The main process enumerates non-internal IPv4 addresses with `node:os.networkInterfaces()` for display; it never performs a public-IP lookup. Bearer-token authentication is mandatory in both modes and uses a constant-time compare; an enabled server with no token fails closed. `McpServerHost.reconfigure(settings, service)` starts/stops/restarts on config change; `will-quit` stops it. Port `0` binds an ephemeral port and reports the real one back. The all-interface mode is plaintext HTTP, so the Settings UI displays a trusted-network-only warning and requires confirmation.
- **Tool surface** (`src/main/mcp/ptnotesServer.ts`): a fixed, deliberate set built from the chat's `PTTool`s — `list_projects` plus notes (5), kanban (6), planner (7) and database (3: `database_schema`, `database_query`, `database_execute`) tools; up to 22 total (19 with the default categories, since database is off by default). File/skill/web/module/browser/`ask_user` tools are **not** exposed. Uses the low-level SDK `Server` (raw JSON Schema from the shared tool definitions) with `ListToolsRequestSchema` / `CallToolRequestSchema`. The notes/kanban/planner/database categories are individually toggleable (`McpServerCategories`, database defaults **off**); `buildMcpTools(categories)` filters the list (and each session is built with the categories active at start), while `list_projects` is always present.
- **Project scoping:** every tool except `list_projects` gets a **required** `project` schema property injected (the shared definitions are copied, never mutated) and the call is rejected if it is missing.
- **Destructive tools:** `delete_note` / `delete_kanban_card` / `database_execute` map `ctx.confirm` to an MCP **elicitation** (`elicitation/create`); a client that does not advertise the `elicitation` capability cannot delete or run SQL writes — the tools return their standard cancelled result. `database_execute` also runs through the isolated database worker and auto-backs up the database file. Secrets in kanban attributes use a per-session in-memory map (`registerSecret` + `resolveSecretTokens`), never persisted.
- **Config** (`McpServerSettings { enabled, port, token, categories, listenOnAllInterfaces }`) lives in `userData/ptnotes-settings.json` (chmod 600); missing/legacy `listenOnAllInterfaces` values normalize to `false`. IPC: `mcpServer:getStatus` / `mcpServer:update` / `mcpServer:regenerateToken`; the renderer pane shows status, port, token, per-category toggles, the network-access toggle and warning, detected endpoint selection, and a copy-ready client config snippet that uses the selected network URL in all-interface mode (or loopback otherwise). Changing categories or the listen mode restarts the host (existing sessions drop them).

## Web UI mode

One codebase, two front ends. The desktop app is untouched; a second, headless mode is started from its own process:

```bash
ptnotes web                                   # 127.0.0.1:9380
ptnotes web --host 0.0.0.0 --port 9380        # LAN
ptnotes web --doc-path ~/notes --data-path ~/.ptnotes-state
ptnotes web --token mycode                    # fixed access code
ptnotes web --no-auth                         # no access code (trusted networks only)
```

- **CLI** (`src/shared/cliArgs.ts`, pure): scans `process.argv` for the `web` subcommand (tolerating Electron's own flags and the injected app path, so `ptnotes web …`, `electron . web …` and `electron-vite dev -- web …` all work) and for `--flag value` / `--flag=value`. `--help` prints the usage and exits. `--data-path` sets `app.setPath('userData')` **before** any store is constructed (both modes); `--doc-path` creates the folder and persists it as `rootDir` (the same setting as Settings ▸ Storage). `~` is expanded for both.
- **Mode branch** (`src/main/index.ts`, `src/main/server/index.ts`, `src/main/core.ts`): `initCore()` in `core.ts` is Electron-free and holds everything both hosts share — stores, services, bots/jobs/modules and the core `rpc.handle` registrations. Host differences live behind `Host` (`src/main/host/`): `electronHost` supplies `app.getPath(...)` paths + `utilityProcess.fork` workers; `nodeHost` supplies OS defaults + `child_process.fork` workers. Desktop additionally registers `ptfile://` + the menu/splash, calls `bindRegistryToIpc()`, registers the Electron-only clipboard channels and installs the window broadcast sink. The Electron `web` subcommand forks `out/main/server.js` in a utility process (no Chromium); the Node server sets the SSE sink, starts the HTTP server and quits on SIGINT/SIGTERM/SIGHUP. Docker runs the same `node out/main/server.js web` entry.
- **Node server config**: CLI flags win over `PTNOTES_*` env vars (`PTNOTES_HOST`, `PTNOTES_PORT`, `PTNOTES_TOKEN`, `PTNOTES_DATA_PATH`, `PTNOTES_DOC_PATH`, `PTNOTES_NO_AUTH`) which win over defaults; the Docker image defaults to `0.0.0.0:9380` with `/data/config` + `/data/notes`. The session cookie gains `Secure` when `X-Forwarded-Proto: https` (nginx termination).
- **One API, two transports** (`src/shared/api.ts`): `createApi(transport)` is the single source of truth for `window.ptnotes` (the 566-line preload became this factory). The preload binds it to `ipcRenderer` (`src/preload/index.ts`); the renderer's `webBridge.ts` binds it to `fetch` + `EventSource` and is installed from `main.tsx` only when no preload ran. `ptnotes.ui.mode` is `'desktop' | 'web'` and is what the renderer branches on.
- **Registry** (`src/main/rpc/registry.ts`): one `RpcRegistry` singleton — `handle` (request/response), `on` (send-only), `channels()` / `pushChannels()` for the IPC adapter. Every call receives `InvokeCtx { send, platform }`; `ctx.send` goes to the calling window (desktop) or pushes an SSE frame (web). All 160 channel names are unchanged.
- **HTTP transport** (`src/main/rpc/httpServer.ts`, plain `node:http`, no new dependencies):
  - `POST /api/invoke` — `{ channel, args }` → `{ ok, result, error, actions }` with `rpcCodec` (Uint8Array ↔ `{__b64}`) on the way in and out; 128 MB body cap, so uploads ride through invoke as base64.
  - `GET /api/events` — SSE: every `broadcast(channel, payload)` and every `ctx.send`, plus heartbeats; auto-reconnects.
  - `GET /api/blob/<id>` — one-shot downloads (Excel export, diagram/image saves) held in memory for 10 minutes.
  - `GET /api/file?path=` — serves local files for images/PDF previews. **realpath-resolved and restricted to the project root**; every response carries a `Content-Disposition` (`inline` normally, `attachment` with `download=1`) whose file name is derived from the resolved path — never from the query string — so downloads keep their real name instead of the URL's last segment.
  - `GET /` — the built renderer; in dev it proxies to `ELECTRON_RENDERER_URL` (including the WS upgrade) so same-origin holds.
- **Auth**: a random token (or `--token`) is printed as a deep link `http://127.0.0.1:9380/?t=<token>`, which exchanges it for an `HttpOnly; SameSite=Strict; Max-Age=2592000` `ptnotes_session` cookie. Unauthenticated page requests get an inline login form posting to `POST /api/session`; scripts may use `Authorization: Bearer`. Comparison is constant-time. Loopback binds validate `Host` against `127.0.0.1`/`localhost`/`::1` (DNS-rebinding), non-loopback binds print a warning, and an `Origin` header must match the request host.
- **Platform services** (`src/main/platform.ts`, `platformDesktop.ts`): dialogs/reveal/open behind `PlatformServices`. Web `showOpenDialog()` → `[]` and `showSaveDialog()` → `null`, so handlers branch on `ctx.platform.mode === 'web'` and answer with `putBlob(...)` + `emitClientAction(...)`. Client actions (`download` / `open`) are collected per request through an `AsyncLocalStorage` sink set by the HTTP adapter (the handler signatures are unchanged, and desktop never collects any) and executed by the web bridge: download via a synthetic `<a download>`, open via `window.open` with a download fallback.
- **Broadcast bus** (`src/main/rpc/bus.ts`) replaces the `BrowserWindow.getAllWindows()` loops. Desktop sink: every window (`jobs:event` `notify` still flashes the taskbar when unfocused). Web sink: every SSE client.
- **Uploads**: `files.getPathForFile` returns `''` in a browser, so the two new channels that carry bytes instead of a path exist: `files:copyBufferToProject(project, fileName, data)` (chat + editor drops, content-checked) and `files:importDroppedData(project, destSubpath, fileName, data)` (raw explorer drop). Gallery drops and "Add images" fall back to `gallery.importData`.
- **Renderer branches** (`src/renderer/src/uiMode.ts`, `isWebUi()`): reveal/export affordances relabel to **Download** with a download icon (the notes list drops Show in Folder in web mode — exporting a note, with its images when it references them, is the Download item); Settings ▸ Storage edits the root path in a text field instead of opening a native picker; the gallery picker uses a hidden `<input type="file">`; `ptfile://` URLs become `/api/file?path=…` (`ptFileUrl` / `resolveImageSrc`); keyboard fallbacks for global find, menu Select All and the planner's undo/redo interception live in `webBridge.ts` (gated by the local `planner:set-edit-active` flag), and a capture-phase `contextmenu` listener cancels the browser's own menu so only the app's menus appear (Electron never showed one either).
- **Not run alongside the desktop UI**: don't point both at the same `--data-path` at the same time — `ptnotes-settings.json` is plain JSON with last-write-wins.

## Notes & caveats

- DuckDuckGo scraping can be rate-limited; errors are surfaced to the model so it can retry/adapt.
- Tool count is 30 with default toolsets (27 built-in + 3 Database; Browser adds 12 when enabled) — a guideline; acceptable tradeoff for the skills + HITL + module orchestration + planner + database features.
- `ask_user` is **chat-only by default**: module subagents never receive it (filtered out of the module tool list), and `ToolContext.ask` is absent in module runs so it can never pop a dialog from a background run. The one exception is the hidden **bot-task** module, which receives a group-chat ask handler (see the bots section) — questions surface as interactive group-chat bubbles, never as dialogs.
- **`ask_user` secrets**: questions with `secret: true` render a masked (`type="password"`) input with a lock badge; the answer travels over IPC into an in-memory `Map<id, value>` on the `ChatSession` (`src/main/ai/chatSession.ts`) and the tool result returns only a `${SECRET:<id>}` token (12-hex id, `src/shared/secrets.ts`). When a later tool call's name starts with `browser_`, `ChatSession.executeTool` deep-resolves tokens in the args right before execution (substitution is deliberately **browser-tools-only**, so secrets can never reach notes/files); unknown/stale tokens fail the tool call without executing it. The token — never the value — appears everywhere else: model context, raw AI trace JSONL, persisted chat JSON, streamed tool events, and UI bubbles. Secrets die with the session (cleared on "new chat" / app quit).
- `submit_result` is **module-only** and `start_module`/`wait_modules` are **chat-only**: module subagents never receive them (their tool list is `baseTools` minus `ask_user` — re-included only for bot-task runs with an ask handler — plus the module's own tools and `set_plan`/`update_step` — plus `submit_result` only when the run has an `expectResult`), so no module-nesting of module runs.
- API key must never be committed or bundled into the renderer.
- The persistent project registry only records known project names/paths — it never stores file contents; the folder on disk remains the source of truth.
- `note:<notename>` uses the note's slugified file name (as shown in the Notes list), so the `@` picker should insert the exact list name.
- `kanban:<card title>` uses the card's title, so the `!` picker should insert the exact title.
- The system prompt instructs the AI to link to skills it mentions as `[skill name](skill:skill name)`; the renderer renders these as clickable pills (book icon) that open **Settings → Skills** and load the skill into the editor (via `openSkillEditor` + the `skillEditRequest` store field).
- The **Browser toolset** (12 `browser_*` tools) is an in-process MCP server + client over `InMemoryTransport`, implemented in `src/main/mcp/`. The server registers tools via the MCP SDK's `registerTool` (zod schemas); the chat session wraps them as `PTTool` via `client.callTool`. The browser is launched from `playwright-core` driving installed Chrome/Edge (no bundled Chromium). Headful by default; headless mode requires `ask_user` confirmation via the system-prompt guard and persists the preference to `ptnotes-settings.json`. Toggled in Settings → Toolsets; enabled toolsets are exposed to both the chat and module subagent runs. Each enabled toolset adds tools to every chat turn — more tokens and higher chance of wrong tool selection. If the user closes the browser window/tab between tool calls, the next call self-heals (`src/main/mcp/browser.ts`): with the browser process still connected it reopens a page in the live context (preserving login state) or a fresh context if that closed too; if the process is gone it relaunches; a mid-call disconnect retries once. Page acquisition is serialized through a single ensure-queue so concurrent tool calls share one (re)launch.
- **Database toolset** (3 tools: `database_schema`, `database_query`, `database_execute`) is a built-in toolset over the project SQLite database workspace (`<project>/database/<id>.db`). It is enabled by default (disable via Settings ▸ Toolsets → `disabledToolsets: ['database']`) and shared with chat and module runs. `database_query` rejects writes and runs read-only SQL/object queries through `DatabaseStore`; `database_execute` accepts one write statement, requires `ctx.confirm` (automatic backup via `DatabaseStore.runSql`). Both enforce the executor authorizer (no internal `_ptnotes_*`/`sqlite_*`, no ATTACH/load_extension/write PRAGMAs).
- **`browser_snapshot`** returns a structured JSON accessibility tree with `role`, `name`, and `ref` for each visible element. Hidden elements (`display:none`, `visibility:hidden`, `visibility:collapse`, `opacity:0`, `aria-hidden`, zero-size) are excluded. Interactive elements get unique `ref` strings (`e0`, `e1`, …) set as `data-ptnotes-ref` attributes on the DOM. `browser_click`/`browser_type`/`browser_select_option` accept an optional `ref` parameter for precise targeting; text-based fallback filters to visible elements to avoid clicking hidden matches.
  - **Interactivity detection**: an element is interactive (gets a `ref`) if it has an interactive role (button, link, textbox, …), a `tabindex` (≠ `-1`), is an `<a>`/`<area>` with `href`, carries any inline `on*` event-handler attribute (`onclick`, `onmousedown`, `onpointerdown`, `ontouchstart`, …), has an interactive ARIA attribute (`aria-haspopup`, `aria-expanded`, `aria-pressed`, `aria-activedescendant`, `aria-controls`), or computes to `cursor: pointer`. The last two catch framework-built clickables (React/Vue `onClick`, jQuery `.on()`) on plain `span`/`div` that have no `onclick` attribute; a JS-attached handler on an element with default cursor and no ARIA/`on*` markers is still undetectable without runtime instrumentation.
  - **Naming**: `aria-label` → `aria-labelledby` → `<label>` association (wrapping or `for=`) → placeholder → `title` → `alt` → text content; input buttons (`submit`/`reset`/`button`/`file`) read the `value` attribute; named SVGs use `<title>`. Leaf-only text fallback avoids duplicating child text. Nodes with no accessible name omit the `name` field entirely and instead carry `tag` (the lowercase HTML tag, e.g. `"div"`) so they stay identifiable.
  - **State & values**: textbox/searchbox/spinbutton expose their current `value`; combobox exposes selected options; checkbox/radio/switch state prefers `aria-checked` (with `indeterminate` support) over the property; `aria-disabled`, `aria-expanded`, `aria-selected` (plus native `option.selected`), `aria-pressed`, `aria-valuenow` and heading `aria-level` are captured; `aria-describedby` becomes `description`.
  - **Scope**: traverses open shadow roots (`shadowRoot`) and same-origin iframes (`contentDocument`; cross-origin safely skipped). `contenteditable` elements infer role `textbox` and are interactive. Extra roles: `separator` (hr), `progressbar` (progress/meter), `status` (output), `search`, `list` (menu/dl), `listbox` (datalist / multi-select), `link` (area), `img` (canvas, titled SVG). Explicit `role="presentation"/"none"` renders as a transparent container without name/state/ref.
  - **Output hygiene**: depth-cut subtrees are marked `truncated: true`; traversal stops at a node cap (default 1500 **visible** elements, overridable per call via the `maxNodes` parameter) and sets top-level `nodesTruncated` instead of slicing JSON mid-string. Supports `depth`, `boxes`, and `maxNodes` parameters.
- **`browser_screenshot`** saves PNGs to `<project>/screenshots/` via `PTNotesService.screenshotsDir()`. Accepts optional `project` parameter; when omitted, the chat tool wrapper injects the session's active project at call time, and the tool errors if there is no active project.
- **`ptfile://` custom protocol** serves local image files for chat rendering and PDFs for the explorer's preview. Registered via `protocol.registerSchemesAsPrivileged` (before `app.ready`) and `protocol.handle` (after `app.ready`) with `fs.readFile`. CSP updated (`img-src 'self' data: ptfile:`, `frame-src ptfile:`). Markdown image tags with absolute paths are converted to `ptfile://local/…` in the renderer's `MarkdownContent` component.
- **Web UI limitations (inherent, by design):** OS reveal → **Download** (files only: in the web UI the Download button/menu item is disabled for a folder and `webPlatform.reveal` ignores directories, since `/api/file` serves files only); `files:openExternal` → new tab for types a browser displays itself (images, PDF, plain text/JSON/CSS/JS — `isOpenInTab` in `src/main/rpc/mime.ts`), a **download** for everything else (`html`/`svg` included: served from the app origin, a tab would run project scripts with the session cookie), named by the response's `Content-Disposition` (a popup-blocked tab still falls back to a download); native folder/file pickers → a text field (root path), `<input type="file">` (gallery) and byte-upload drop handlers; right-click never opens the browser's context menu (only the app's own menus, or nothing); no splash screen, application menu, taskbar flash, window-state memory or Chromium PDF-plugin **Escape** (the overlay's ✕ still works); headful Browser-toolset windows open on the **server host**, not the browser's machine; chart/diagram/infographic/PDF/database workers stay in isolated child processes on the server host and render there. Without a browser connected to the session, only curl-level checks (server up, `/api/invoke`, `/api/events`, `/api/file`) are possible.
- **Toolsets settings category** holds built-in toolsets (Browser, Database) plus user-configured external MCP servers. Enable/disable state is persisted in `ptnotes-settings.json` as `disabledToolsets`; server configs live in `userData/mcp-servers.json`. Implemented in `src/main/mcp/servers.ts` (registry), `src/main/mcp/external.ts` (`McpClientManager`: lazy connect, reconnect-on-config-change, `closeAll()` on quit), `src/main/mcp/toolsets.ts` (built-in Browser/Database toolsets, dynamic `mcp-<serverId>` toolsets + prompt section), and `src/main/ipc/mcp.ts` (`mcp:listServers` / `mcp:save` / `mcp:delete` / `mcp:test`). External tools are namespaced `mcp__<server>__<tool>`; a broken server is skipped (chat still works) and retried next turn. Enabled-toolset tools are appended to module runs in `ModuleRunManager` so chat and subagents share one tool code path.

## Docs

- `README.md` — user-facing overview, features, and commands.
- `CHANGELOG.md` — versioned change log.
