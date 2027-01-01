# AGENTS.md

Guidance for AI coding agents working in this repository. The full technical design lives in
`docs/ARCHITECTURE.md` — read it on demand when a task touches architecture, on-disk layout,
IPC, AI/chat features, module rendering, or the UI.

## Project

PTNotes is a desktop app (Electron) for markdown notes, kanban task boards, project schedules/planner, and an AI chat assistant, organized by **project** — each project is a folder on disk.

## Stack

- Electron 44 + electron-vite 5 + Vite 7
- React 19 + TypeScript
- TipTap v3 (markdown in/out via `@tiptap/markdown`)
- zustand (app state)
- `openai` npm SDK with `baseURL` override (works with OpenAI, OpenRouter, Groq, LM Studio, Ollama, etc.)
- `node:sqlite` (built into Electron's Node 22 — zero-dependency storage for the bots system)
- cheerio (local HTML → text parsing for `web_fetch`)
- `isomorphic-mermaid` (in-process module diagram rendering)
- `@antv/infographic` (in-process module infographic rendering)
- `docx` (in-process module Word-document rendering)
- Plain CSS (no UI framework), `react-markdown` + `remark-gfm` + `remark-breaks` for chat rendering
- electron-builder for packaging (optional)

## Commands

```bash
npm run dev          # development with HMR
npm run test         # service / AI tools / chat session / markdown / bots tests (tsx scripts/)
npm run typecheck    # tsc --noEmit (node + web)
npm run lint         # eslint --cache .
npm run format       # prettier --write .
npm run build        # typecheck + electron-vite build
npm run build:win    # electron-vite build + electron-builder --win
npm run build:mac    # electron-vite build + electron-builder --mac (DMG + zip)
npm run build:linux  # electron-vite build + electron-builder --linux
```

Run `npm run typecheck` and `npm run lint` after any change.

## Security invariants (do not break)

- The renderer must **never** access the network or filesystem; all I/O goes through IPC to the main process.
- The AI API key lives only in `userData/ai-provider.json` (chmod 600), read by the main process — never bundle it in the renderer. Keys are plain text across the AI provider profile set (no encryption).
- External MCP server configs (command/args/env/headers) live only in `userData/mcp-servers.json` (chmod 600), read by the main process; the renderer only reads/writes them through the Settings Toolsets pane (`mcp:listServers` / `mcp:save` / `mcp:delete` / `mcp:test`). MCP clients spawn child processes / make HTTP requests from the **main** process only.
- The built-in MCP **server** (Settings ▸ MCP Server, `mcpServer:*` IPC) runs entirely in the main process and requires a bearer token stored with the settings in `userData/ptnotes-settings.json` (chmod 600). It binds **loopback only by default**; the user may explicitly opt into all IPv4 interfaces (`0.0.0.0`), which also disables the loopback `Host` allowlist for remote access. This opt-in is plaintext HTTP and must remain clearly warned as trusted-network-only. It exposes a fixed tool set (`list_projects` + the notes/kanban/planner tools from `src/main/ai/tools.ts` and the database tools from `src/main/ai/databaseTools.ts`, with per-category on/off toggles; the database category defaults off); every project tool requires an explicit `project`. `database_execute` writes require confirmation (MCP elicitation) and run through `DatabaseStore` with automatic backups. Never broaden it to filesystem/network/module tools without revisiting this invariant.
- Chat HTML is rendered via `react-markdown` with raw HTML escaped (XSS-safe).
- The **web UI** (`ptnotes web`, `src/main/rpc/httpServer.ts`) exposes the same RPC registry over HTTP from the main process: it must keep token/session auth (constant-time compare, `HttpOnly; SameSite=Strict` cookie or `Authorization: Bearer`), the loopback `Host` allowlist, same-host `Origin` checks on POST, the body-size cap, and `GET /api/file` realpath-restricted to the project root (never replicate the desktop `ptfile://` protocol's absolute-path freedom). It may only expose channels already registered on the `rpc` registry — never a broader filesystem/network surface.
- `window.ptnotes` has exactly one definition: `createApi(transport)` in `src/shared/api.ts`. The preload binds it to IPC, `src/renderer/src/webBridge.ts` binds it to HTTP+SSE. Add/rename channels there **and** register them with `rpc.handle`/`rpc.on` in `src/main/ipc/**` — never fork an API shape per transport.
- Chart/diagram/infographic/PDF/database workers must stay isolated processes: module tools must call `renderChartIsolated` / `renderDiagramIsolated` / `renderInfographicIsolated` and the shared code must spawn them through `Host.spawnWorker` (Electron `utilityProcess` on desktop, `child_process.fork` in the Node web server), never render on the main process. The core (`src/main/**` outside `host/electronHost.ts`, `platformDesktop.ts`, `ipc/clipboard.ts`, `index.ts`, `rpc/ipcAdapter.ts`) must not import `electron` at runtime — the standalone Node server bundles the same core. Full rules: `docs/ARCHITECTURE.md` → Security invariants.

## Conventions

- Follow existing patterns in neighboring files (store actions, IPC handler shapes, component style).
- Project names and note/chat ids are slugified and validated before building file paths (see `validateNoteId` / `chatDir` in `PTNotesService`).
- Main-process handlers take `InvokeCtx` (`{ send, platform }`) — never an `IpcMainInvokeEvent`. Native dialogs, reveal and "open with system app" go through `ctx.platform.*` / `getPlatform()`, never a direct `dialog`/`shell` import in `src/main/ipc/**`; browser-unavailable branches use `ctx.platform.mode === 'web'` and answer with `putBlob` + `emitClientAction`. Broadcasts use `broadcast(channel, payload)` (`src/main/rpc/bus.ts`), never a `BrowserWindow.getAllWindows()` loop.
- Planner schedule ids are validated with `validateScheduleId` (same guard as note ids) before building file paths.
- Kanban storage is a JSON board file (`kanban/board.json`): columns + a flat `cards[]` (array order = card order); card ids are UUIDs. A legacy `TODO.md` migrates to the board on first load (open → To Do, checked → Done) and is deleted. **All kanban mutations (UI, chat tools, background runs) go through the granular `*Kanban*` service methods under the per-project lock — never whole-board saves.** Card field edits must not touch `comments` (comments only change via the dedicated comment methods), so background comments added while a card modal is open survive.
- Planner schedules are JSON in `<project>/planner/<slug>.json` with a shared `calendar.json` working-day config. The pure date/rollup engine lives in `src/shared/planner.ts` and must stay shared (main + renderer + tests) — do not duplicate the math.
- Planner UI: the store's `scheduleContent` is the single source of truth for the editor; parents' plan fields are rolled up from children (read-only in the UI), `On Hold` is manual-only, and actual dates are never computed. The Gantt view (`GanttChart.tsx`) is a second rendering of the same tree: the view choice is component-local (session-only, resets on schedule change), and all Gantt edits must route through `editTask`/`commit` like the table view — start-edge drags keep `planEnd` fixed and recompute duration (deliberately not `applyDateRule`).
- Planner task dependencies: leaf tasks only, links as `dependsOn?: TaskLink[]` (`FS/SS/FF/SF` + working-day `lag`; FS lag 0 = next working day after the predecessor's planEnd). All link math is pure in `src/shared/planner.ts` (`applyDependencies` topological pass + `linkConstraints` + `validateLinks` / `detectCycle` / `eligibleLinkTargets`) — do not duplicate it. Every mutation (editor `commit()`, chat tools, `rerollSchedules`) flows through `stripInvalidLinks` → `applyDependencies` → `rollupScheduleTasks`; incoming FS/SS pin `planStart`, FF/SF pin `planEnd`, both pin duration too, and pinned fields must stay read-only in every editing surface (grid cells disabled, Gantt edge/move drags blocked with the controlling predecessor named). Deleting a task strips links pointing at it (`removeTaskLinks`).
- Planner undo/redo history lives in the store as per-schedule stacks (`plannerUndo`/`plannerRedo`). Text/number field edits are captured on focus and recorded as a single undo step when the field loses focus (blur); discrete actions (add/delete/move/status/date/columns) record immediately in `commit()`. Keyboard interception (`before-input-event`) is gated by a main-process `planner:set-edit-active` flag so it never hijacks the markdown/chat/native undo.
- Planner snapshots: per-schedule file history in `<project>/.data/snapshots/planner/<scheduleId>/`. Captures and prunes only run through the helpers in `src/main/service/snapshots.ts` inside the per-project planner lock (hook lives in `writeSchedule`); retention math (`planSnapshotPrune`) and the filename codec are pure in `src/shared/snapshots.ts` — do not duplicate either. Tagged snapshots are purge-exempt; restore must keep its forced pre-restore capture so it stays reversible.
- Bots group chat: bots are global identities (`userData/bots.db`); group chats/messages/memories/task queue are per-project SQLite (`<project>/.data/bots/groupchat.db`). The routing rules (untagged → leader, `@bot` tags, relay budget, 8-turn cap, `assign` directive parsing) live as **pure functions in `src/shared/bots.ts`** — do not duplicate them in the orchestrator. All bot chat turns are tool-less non-streamed completions; real work only happens via the hidden `bot-task` module (single-flight per bot, queue in the orchestrator), which must stay hidden from the Modules UI/`start_module` listings. The project DB is opened for a single call and closed right after it (`DELETE` journal mode — no `-wal`/`-shm` sidecar, no handle held), so a cloud drive can sync the folder: never cache a `DatabaseSync` or switch it back to WAL.
- Scheduled jobs: per-project SQLite (`<project>/.data/jobs/jobs.db`) with run history + per-run trace JSONL under `<project>/.data/jobs/`, kept separate from chat/groups/modules and purged after 30 days. All schedule math (time-rule expansion, +2-min exact window after the set time with a 3-min dedupe, next-run computation, retention plan) is **pure in `src/shared/scheduleJobs.ts`** — do not duplicate it in the scheduler. Mutations go through `JobsStore`; the minute-tick `JobScheduler` must keep the per-project inflight map and the per-job single-flight guard (a job never runs twice concurrently; `Execute now` shares the same guard). Job final answers of exactly `**NO RESPONSE**` never emit a `notify` event. The DB is opened for a single call and closed right after it (`DELETE` journal mode — no `-wal`/`-shm` sidecar, no handle held), so a cloud drive can sync the folder: never cache a `DatabaseSync` or switch it back to WAL, and never let a read create the file (the scheduler polls every project each minute).
- Toolsets (Browser + user-configured external MCP servers) add tools to the chat **and** module subagent runs through the single `buildChatTools` path in `src/main/mcp/toolsets.ts`. Each external server is a dynamic `mcp-<serverId>` toolset with tools namespaced `mcp__<server>__<tool>`; connection lifecycle lives in `src/main/mcp/external.ts` and configs in `src/main/mcp/servers.ts`. After changing a server config, close its client and call `invalidateToolsetCache('mcp-<id>')`.
- Use existing utilities; do not add new dependencies without checking `package.json`.
- Do not add comments unless necessary.

## Reference

For the full technical design — product decisions, on-disk layout, source tree, security
invariants, UI layout, IPC surface (`window.ptnotes`), AI chat feature (flow, tools, module
orchestration, raw AI trace, PDF attachments, chat UI, slash commands, settings dialog), and
notes & caveats — read `docs/ARCHITECTURE.md`.

## Docs

- `README.md` — user-facing overview, features, and commands.
- `CHANGELOG.md` — versioned change log.
