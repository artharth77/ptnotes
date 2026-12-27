export interface Project {
  name: string
  path: string
  noteCount: number
  pathExists: boolean
}

export type CreateProjectResult = Project & { welcomeCreated: boolean }

export interface NoteMeta {
  id: string
  name: string
  /** Folder path relative to the notes root ('' = root). */
  folder: string
  updatedAt: number
  createdAt: number
  starred: boolean
}

export interface NoteFolder {
  /** Folder path relative to the notes root (e.g. 'a/b'). */
  path: string
  /** Last path segment. */
  name: string
  /** Parent folder path ('' = notes root). */
  parent: string
}

export interface NoteRenameResult {
  note: NoteMeta
  /** Ids of notes whose markdown links were rewritten to the new name. */
  updated: string[]
}

export interface NoteMoveAnalysis {
  note: NoteMeta
  toFolder: string
  /** Image references inside the moved note that change with folder depth. */
  imageLinks: { from: string; to: string }[]
}

export interface NoteMoveResult {
  note: NoteMeta
  /** Ids of notes whose content was rewritten. */
  updated: string[]
  /** Number of image references rewritten in the moved note. */
  imagesUpdated: number
}

export interface NoteLinkGroup {
  /** Resolved note id; null for an outgoing link whose target does not exist yet. */
  noteId: string | null
  /** Note id, or the normalized link target when unresolved. */
  name: string
  folder: string
  /** Distinct explicit link labels (wiki `|label` / markdown link text). */
  labels: string[]
}

export interface NoteLinksResult {
  incoming: NoteLinkGroup[]
  outgoing: NoteLinkGroup[]
}

export interface NoteSearchMatch {
  noteId: string
  name: string
  folder: string
  snippet: string
  line: number
  matchStart: number
  matchEnd: number
}

export type Tab = 'notes' | 'kanban' | 'planner' | 'database' | 'dashboard' | 'modules' | 'files'

export interface AIProviderConfig {
  baseUrl: string
  apiKey: string
  model: string
  uploadPdfEnabled?: boolean
}

/** A named AI provider profile: one endpoint/apiKey/model combination. */
export interface AIProfile {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  model: string
}

/** The full AI config: a set of profiles plus the active one and the global PDF toggle. */
export interface AIConfig {
  profiles: AIProfile[]
  activeProfileId: string
  uploadPdfEnabled: boolean
}

export interface StorageSettings {
  rootDir: string
  disabledModules?: string[]
  disabledToolsets?: string[]
  browserHeadless?: boolean
  browserMaximize?: boolean
  browserIgnoreHttpsErrors?: boolean
  theme?: 'light' | 'dark' | 'system'
  fontSize?: 'small' | 'default' | 'large' | 'xlarge'
  uiDensity?: 'compact' | 'cozy'
  vtabStyle?: 'icons' | 'labels'
  vtabIconColor?: 'mono' | 'color'
  editorFontFamily?: 'sans' | 'serif' | 'mono'
  /** Frosted translucent surfaces; false renders every frost surface solid. */
  surfaceTranslucent?: boolean
  /** Last left-panel visibility; restored on next launch. */
  sidebarVisible?: boolean
  /** User enable/disable choices for builtin (app-shipped, read-only) skills, keyed by skill name. */
  builtinSkillOverrides?: Record<string, boolean>
  /** Built-in MCP server exposed to external clients (disabled and loopback-only by default). */
  mcpServer?: McpServerSettings
}

export interface AppearanceSettings {
  theme: 'light' | 'dark' | 'system'
  fontSize: 'small' | 'default' | 'large' | 'xlarge'
  uiDensity: 'compact' | 'cozy'
  vtabStyle: 'icons' | 'labels'
  vtabIconColor: 'mono' | 'color'
  editorFontFamily: 'sans' | 'serif' | 'mono'
  surfaceTranslucent: boolean
  sidebarVisible: boolean
}

/** Persisted main-window geometry restored on next launch. */
export interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  isMaximized?: boolean
}

/** A registered module's availability state shown in Settings ▸ Modules. */
export interface ModuleSettings {
  id: string
  name: string
  summary: string
  enabled: boolean
  /** Optional external link shown under the module row (e.g. a template gallery). */
  link?: { label: string; url: string }
}

/** A registered toolset's availability state shown in Settings ▸ Toolsets. */
export interface ToolsetSettings {
  id: string
  name: string
  summary: string
  enabled: boolean
  toolCount: number
  headless?: boolean
  maximize?: boolean
  ignoreHttpsErrors?: boolean
  /** Present for external MCP toolsets: the editable server config. */
  mcp?: McpServerConfig
  /** Present for external MCP toolsets: live connection state. */
  status?: { connected: boolean; error?: string }
}

/** A user-configured external MCP server (stored in userData/mcp-servers.json). */
export interface McpServerConfig {
  id: string
  name: string
  transport: 'stdio' | 'http'
  /** stdio only: executable to spawn. */
  command?: string
  /** stdio only: command line arguments. */
  args?: string[]
  /** stdio only: extra environment variables (merged over the default environment). */
  env?: Record<string, string>
  /** http only: Streamable HTTP endpoint. */
  url?: string
  /** http only: extra request headers (e.g. Authorization). */
  headers?: Record<string, string>
  enabled: boolean
}

/** Result of a one-off MCP connection test. */
export interface McpTestResult {
  ok: boolean
  toolCount?: number
  error?: string
}

/** Tool categories the built-in MCP server can expose to external clients. */
export interface McpServerCategories {
  notes: boolean
  kanban: boolean
  planner: boolean
  database: boolean
}

export type McpServerListenAddress = '127.0.0.1' | '0.0.0.0'

/** Persisted config for the built-in MCP server exposed to external clients. */
export interface McpServerSettings {
  enabled: boolean
  port: number
  token: string
  categories: McpServerCategories
  /** Opt in to trusted-network access on all IPv4 interfaces. */
  listenOnAllInterfaces: boolean
}

/** Live status of the built-in MCP server shown in Settings ▸ MCP Server. */
export interface McpServerStatus {
  enabled: boolean
  running: boolean
  port: number
  /** Loopback Streamable HTTP endpoint, e.g. `http://127.0.0.1:3737/mcp`. */
  url: string
  token: string
  categories: McpServerCategories
  listenOnAllInterfaces: boolean
  listenAddress: McpServerListenAddress
  /** Detected non-internal IPv4 Streamable HTTP endpoints for all-interface mode. */
  networkUrls: string[]
  sessionCount: number
  toolCount: number
  error?: string
}

export interface AppSettings {
  storage: StorageSettings
  ai: AIProviderConfig
}

/** App + runtime version info shown in Settings ▸ About (populated by the main process). */
export interface AboutInfo {
  name: string
  version: string
  electron: string
  chrome: string
  node: string
  /** Production dependencies as `name@version` lines, one per entry. */
  dependencies: string[]
}

// ---- Skills (named instruction documents the AI can load on demand) ----

export type SkillScope = 'global' | 'project' | 'builtin'

export interface SkillMeta {
  scope: SkillScope
  name: string
  description: string
  /** Whether the skill is offered to the AI. Disabled skills are excluded from the system-prompt index and refused by `read_skill`. */
  enabled: boolean
}

export interface SkillList {
  global: SkillMeta[]
  project: SkillMeta[]
  builtin: SkillMeta[]
}

export interface SkillContent extends SkillMeta {
  content: string
}

export interface TokenUsage {
  input: number
  output: number
  cached?: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  toolCalls?: ToolCallInfo[]
  error?: boolean
  attachments?: ChatAttachment[]
  usage?: TokenUsage
}

export type PdfAttachmentKind = 'extract' | 'upload'

export interface ChatAttachment {
  id: string
  kind: 'pdf' | 'text'
  name: string
  savedPath: string
  mode: PdfAttachmentKind
  pageCount?: number
  charCount?: number
  truncated?: boolean
}

export interface PdfExtractResult {
  text: string
  pageCount: number
  charCount: number
  truncated: boolean
  page?: number
  totalPages?: number
}

/** Result of rendering a mermaid diagram source for the note editor preview. */
export interface MermaidRenderResult {
  ok: boolean
  svg?: string
  diagramType?: string
  width?: number
  height?: number
  error?: string
}

/** Result of saving a rendered diagram as PNG/SVG via the save dialog. */
export interface DiagramSaveResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

/** Result of exporting a note (markdown, or a zip with its referenced gallery images). */
export interface NoteExportResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export interface InfographicRenderResult {
  ok: boolean
  svg?: string
  png?: string
  template?: string
  width?: number
  height?: number
  error?: string
}

/** Base page info for the PDF page manager (1-based page order). */
export interface PdfInfo {
  pages: number
  /** Source rotation of each page, in page order (0/90/180/270). */
  rotations: number[]
}

/** One rendered PDF page thumbnail (base64 JPEG data URL). */
export interface PdfPageThumbnail {
  page: number
  dataUrl: string
  width: number
  height: number
  /** The rotation the thumbnail was rendered with. */
  rotation: number
}

/** One entry in a page-manager save: 1-based source page + final rotation. */
export interface PdfPageEdit {
  page: number
  rotation?: 0 | 90 | 180 | 270
}

/** One entry in a project files folder (the `#` file-mention picker). */
export interface FileEntry {
  name: string
  isDir: boolean
}

/** Sort key of the file explorer listing. */
export type ExplorerSortKey = 'name' | 'type' | 'size' | 'modified'
/** Column sort of the file explorer listing; null = default (service) order. */
export type ExplorerSort = { key: ExplorerSortKey; dir: 'asc' | 'desc' } | null

/** One entry in the file explorer listing (`<project>/files/<subpath>`, one level). */
export interface ExplorerEntry {
  name: string
  /** Path relative to the files root ('' segments are the root itself). */
  path: string
  isDir: boolean
  /** Bytes; null for folders. */
  size: number | null
  /** Last modified, ms epoch. */
  mtime: number
}

/** One folder node in the file explorer tree (folders only). */
export interface ExplorerFolderNode {
  name: string
  /** Path relative to the files root; root node uses ''. */
  path: string
  children: ExplorerFolderNode[]
}

/** File explorer clipboard: paths relative to the files root + copy/cut mode. */
export interface ExplorerClipboard {
  paths: string[]
  mode: 'copy' | 'cut'
}

/** Pending file-explorer operation dialog (new folder / rename / delete confirm). */
export type ExplorerOpsDialog =
  | { kind: 'newFolder'; dir: string }
  | { kind: 'rename'; path: string; name: string }
  | { kind: 'delete'; items: { path: string; name: string }[] }

/** One image in the project gallery (`<project>/notes/images/`). */
export interface GalleryImage {
  name: string
  size: number
  mtime: number
  absPath: string
}

export interface ChatSessionMeta {
  sessionId: string
  project: string
  title: string
  createdAt: number
  updatedAt: number
  messageCount: number
}

export interface ChatThread {
  sessionId: string
  title?: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
}

export interface ToolCallInfo {
  id: string
  name: string
  args: Record<string, unknown>
  /** Defined once the tool finished executing; absent while receiving/queued/running. */
  ok?: boolean
  result?: string
  /** Transient lifecycle while the chat is live: receiving (streaming from the model) → queued → running → done. Absent on persisted/historical tool calls. */
  status?: 'receiving' | 'queued' | 'running' | 'done'
}

export interface ChatStreamEvent {
  type:
    'message-start' | 'content' | 'tool' | 'message-end' | 'error' | 'confirm' | 'ask' | 'waiting'
  messageId?: string
  content?: string
  toolCall?: ToolCallInfo
  confirm?: ConfirmRequest
  ask?: AskRequest
  error?: string
  /** Module run ids the main chat is currently waiting on (`wait_modules`). */
  runIds?: string[]
  /** Raw provider usage on `message-end` (chat.completions or Responses shape). */
  usage?: unknown
}

// ---- Human-in-the-loop (`ask_user` tool) ----

export interface AskQuestion {
  id: string
  question: string
  /** Empty/omitted → free-text input. Present → single-select radio (or checkbox multi-select when `multiple`). */
  options?: string[]
  multiple?: boolean
  /** Sensitive free-text answer (password, API key). Masked input; the model receives a `${SECRET:<id>}` token, never the value. */
  secret?: boolean
}

export interface AskRequest {
  id: string
  project: string
  questions: AskQuestion[]
  /** Bot-task delete confirmations reuse the ask pipeline; hosts use it to pick the message prefix. */
  kind?: 'confirm'
}

export interface AskAnswer {
  id: string
  /** Selected option text, joined multi-select, or typed free text. */
  answer: string
  /** Full selection list when `multiple`. */
  selections?: string[]
}

export interface AskResponse {
  id: string
  answers: AskAnswer[]
  cancelled?: boolean
}

export interface ConfirmRequest {
  id: string
  project: string
  message: string
  items: string[]
  /** Optional dialog heading (defaults to "Confirm Delete"). */
  title?: string
  /** Optional confirm button label (defaults to "Delete"). */
  confirmLabel?: string
}

export interface ConfirmResponse {
  id: string
  approved: boolean
}

// ---- Modules (background subagent framework) ----

export type ModuleStatus = 'queued' | 'planning' | 'running' | 'done' | 'failed' | 'cancelled'

export type ModuleStepStatus = 'pending' | 'running' | 'done' | 'failed'

export interface ModuleStepState {
  id: string
  name: string
  status: ModuleStepStatus
  detail?: string
  updatedAt?: number
}

export interface ModuleInfo {
  id: string
  name: string
  description: string
}

export interface ModuleRun {
  runId: string
  module: ModuleInfo
  project: string
  title: string
  prompt: string
  status: ModuleStatus
  steps: ModuleStepState[]
  currentStep?: number
  createdAt: number
  updatedAt: number
  startedAt?: number
  finishedAt?: number
  /** Primary output file (first produced). Kept for backwards compatibility. */
  outputFile?: string
  /** Every deliverable file the run produced (in order). */
  outputFiles?: string[]
  summary?: string
  error?: string
  /** Result payload submitted by the module subagent via `submit_result` (free-form string). */
  result?: string
  /** What the main chat asked the module to return, set via the `expect` argument of `start_module`. */
  expectResult?: string
  /** Set on hidden `bot-task` runs: the group-chat bot that owns this background task. */
  botId?: string
  /** Display name of that bot — used to attribute kanban comments the task writes. */
  botName?: string
  /** Group chat the task was assigned from (hidden `bot-task` runs only). */
  groupId?: string
  /** AI provider profile id the task runs with (resolved per-bot override; never the API key). */
  profileId?: string
  /** Per-bot model override applied on top of the profile (empty → profile model). */
  modelOverride?: string
}

/** A message in a module run's subagent conversation transcript (read-only history). */
export interface ModuleChatMessage {
  id: string
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  ts?: number
  /** Tool name for role === 'tool' (also merged into toolCalls for rendering). */
  name?: string
  /** Tool calls made by an assistant turn. */
  toolCalls?: ToolCallInfo[]
}

export type ModuleEventType =
  'status' | 'step' | 'output' | 'error' | 'done' | 'result' | 'chat' | 'tool'

export type ModuleStartResult =
  { ok: true; runId: string; module: ModuleInfo; title: string } | { ok: false; error: string }

export interface ModuleEvent {
  runId: string
  project: string
  type: ModuleEventType
  run: ModuleRun
  step?: ModuleStepState
  stepIndex?: number
  outputFile?: string
  outputFiles?: string[]
  error?: string
  summary?: string
  result?: string
  /** Full updated transcript, attached when `type === 'chat'`. */
  chat?: ModuleChatMessage[]
  /** Subagent tool-call lifecycle snapshot, attached when `type === 'tool'` (transient, not persisted). */
  toolCall?: ToolCallInfo
}

// ---- Raw AI trace (readable app ↔ provider conversation log, JSONL) ----

export type AiTraceEndpoint = 'chat.completions' | 'responses' | 'title'

export type AiTraceRole = 'system' | 'user' | 'assistant' | 'tool'

/** A tool call issued by the assistant, with its payload (`args`). */
export interface AiTraceToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

/** First record of a trace file: the chat/module header info. */
export interface AiTraceHeader {
  type: 'header'
  project: string
  /** Session id (chat) or run id (module). */
  key: string
  kind: 'chat' | 'module'
  startedAt: number
}

/** One readable record of the conversation — a system/user prompt, an assistant (AI)
 *  reply, or a tool response — with timing metadata. Serialized as one JSONL line. */
export interface AiTraceEntry {
  seq: number
  role: AiTraceRole
  ts: number
  /** Processing time: assistant reply latency or tool execution time. */
  durationMs?: number
  /** The message content / prompt / reply / tool result. */
  content?: string
  /** Assistant reasoning (thinking) before the reply, if any. */
  reasoning?: string
  /** Assistant: tool calls it issued (payload only; results appear as `tool` records). */
  toolCalls?: AiTraceToolCall[]
  finishReason?: string
  usage?: unknown
  error?: string
  /** Tool record: the tool name and the call id it answers. */
  name?: string
  toolCallId?: string
  /** Assistant: provider + endpoint used for this reply. */
  model?: string
  baseUrl?: string
  endpoint?: AiTraceEndpoint
  /** Responses (PDF upload) — the attachment reference, never the base64 payload. */
  file?: { filename: string; file_id?: string }
}

/** The raw trace of one chat session or module run, as read back (parsed from the
 *  JSONL file: header record first, then one record per line). */
export interface AiTraceFile {
  project: string
  /** Session id (chat) or run id (module). */
  key: string
  kind: 'chat' | 'module'
  startedAt: number
  updatedAt: number
  entries: AiTraceEntry[]
  /** Absolute path on disk (populated when read back via IPC). */
  path?: string
}

// ---- Planner (project schedules + calendar) ----

export type {
  PercentBasis,
  PlannerExportColumn,
  PlannerExportPayload,
  PlannerExportResult,
  PlannerExportRow,
  PlannerGanttMode,
  PlannerProgressMode,
  ProjectCalendar,
  RolledUpTask,
  Schedule,
  ScheduleMeta,
  ScheduleStatus,
  ScheduleTask,
  ScheduleTitleWidth,
  TaskLink,
  TaskLinkType,
  LinkConstraints,
  LinkIssue,
  LinkViolation
} from './planner'

export type { SnapshotMeta } from './snapshots'

export type {
  BotGroupEvent,
  BotMemoryEntry,
  BotProfile,
  BotTaskQueueItem,
  BotUpsertInput,
  GroupChatData,
  GroupChatMeta,
  GroupMessage,
  GroupMessagePageOpts,
  GroupPatch,
  GroupSenderKind,
  NewGroupInput,
  TagPolicy
} from './bots'

export type {
  KanbanArchive,
  KanbanArchiveMove,
  KanbanBoard,
  KanbanCard,
  KanbanCardComment,
  KanbanCardPatch,
  KanbanColumn,
  KanbanColumnPatch,
  KanbanCommentInput,
  KanbanPriority,
  NewKanbanCardInput,
  NewKanbanColumnInput
} from './kanban'

export type {
  JobScope,
  ScheduleCondition,
  ScheduleJob,
  ScheduleJobEvent,
  ScheduleJobInput,
  ScheduleJobRun,
  ScheduleJobRunStatus,
  ScheduleTimeRule
} from './scheduleJobs'
export { GLOBAL_PROJECT_KEY, projectLabel } from './scheduleJobs'
