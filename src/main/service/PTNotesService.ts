import { promises as fs, type Dirent } from 'fs'
import { createHash, randomUUID } from 'crypto'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'path'
import { getHostPaths } from '../host'
import JSZip from 'jszip'
import { getPlatform } from '../platform'
import type {
  AiTraceEntry,
  AiTraceFile,
  AiTraceHeader,
  ChatSessionMeta,
  ChatThread,
  CreateProjectResult,
  ExplorerEntry,
  ExplorerFolderNode,
  FileEntry,
  GalleryImage,
  NoteFolder,
  NoteLinkGroup,
  NoteLinksResult,
  NoteMeta,
  NoteMoveAnalysis,
  NoteMoveResult,
  NoteRenameResult,
  NoteSearchMatch,
  PdfInfo,
  PdfPageEdit,
  PdfPageThumbnail,
  Project,
  ProjectCalendar,
  Schedule,
  ScheduleMeta,
  SnapshotMeta,
  SkillContent,
  SkillList,
  SkillMeta,
  SkillScope
} from '@shared/types'
import type { ModuleChatMessage, ModuleInfo, ModuleRun } from '@shared/types'
import {
  defaultArchive,
  defaultBoard,
  findColumnByName,
  newCardId,
  newCommentId,
  normalizeArchive,
  normalizeBoard,
  normalizeComments,
  type KanbanArchive,
  type KanbanArchiveMove,
  type KanbanBoard,
  type KanbanCard,
  type KanbanCardPatch,
  type KanbanColumnPatch,
  type KanbanCommentInput,
  type NewKanbanCardInput,
  type NewKanbanColumnInput
} from '@shared/kanban'
import { slugify } from '@shared/slug'
import { isImageFile } from '@shared/filesExplorer'
import { extractNoteImageRefs } from '@shared/noteExport'
import {
  extractNoteLinks,
  resolveNoteByName,
  rewriteNoteLinks,
  type ExtractedNoteLink
} from '@shared/noteLinks'
import {
  MAX_NOTE_FOLDER_DEPTH,
  NOTE_IMAGES_DIR,
  folderBaseName,
  folderParent,
  joinFolderPath,
  normalizeFolderPath,
  relativeImageSrc,
  rewriteNoteImageRefs,
  validateFolderPath
} from '@shared/notePaths'
import {
  applyDependencies,
  countTasks,
  defaultCalendar,
  normalizeCalendar,
  rollupScheduleTasks,
  stripInvalidLinks,
  validateScheduleId
} from '@shared/planner'
import { detectFileKind, detectFileKindFromBuffer, type FileKind } from '../ai/reader'
import {
  captureScheduleSnapshot,
  deleteSnapshotDir,
  deleteSnapshotFile,
  listSnapshotMetas,
  moveSnapshotDir,
  readSnapshotFile,
  setSnapshotTag
} from './snapshots'
import { mergePdfs, pdfPageCount, rebuildPdfPages } from '../pdf/ops'
import { closePdfRender, openPdfRender, renderPdfPage } from '../pdf/pdfRenderer'
import type { SettingsStore } from '../settings'

const WELCOME_ID = 'welcome'
const REGISTRY_FILE = '.ptnotes-projects.json'
const GLOBAL_SKILLS_DIR = '.skills'
const BUILTIN_SKILLS_DIR = 'builtin-skills'
const MAX_LISTED_FILES = 500
const MAX_EXPLORER_TREE_NODES = 2000
const MAX_EXPLORER_TREE_DEPTH = 12
const MAX_PREVIEW_TEXT_BYTES = 2 * 1024 * 1024
const MAX_MANAGE_PDF_BYTES = 50 * 1024 * 1024
const MAX_MANAGE_PDF_PAGES = 500
const MAX_MERGE_FILES = 20
const MAX_MERGE_TOTAL_BYTES = 100 * 1024 * 1024
const MAX_MERGE_TOTAL_PAGES = 500

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes
  let i = -1
  do {
    v /= 1024
    i++
  } while (v >= 1024 && i < units.length - 1)
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}
const WELCOME_NOTE = `# Welcome to PTNotes

This is your first note. Everything you write here is stored as markdown in:

\`notes/welcome.md\`

## Getting started

- Click **+ New** in the **Notes** tab to create a new note.
- Use the **Kanban** tab to keep track of your tasks.
- Open the **AI assistant** (💬 chat icon, top-right) to create or update notes and kanban cards, or research the web and save the findings here.
`

export interface NoteExportPayload {
  data: Buffer
  fileName: string
  mime: string
}

export class PTNotesService {
  private rootDir: string
  private readonly builtinSkillsRoot: string
  private readonly settingsStore?: SettingsStore
  private builtinOverrides: Record<string, boolean> = {}
  private builtinOverridesLoaded = false
  private kanbanLocks = new Map<string, Promise<void>>()
  private noteLocks = new Map<string, Promise<void>>()
  private noteLocations = new Map<string, Map<string, string>>()
  private noteLinkCache = new Map<
    string,
    Map<string, { mtimeMs: number; refs: ExtractedNoteLink[] }>
  >()
  private plannerLocks = new Map<string, Promise<void>>()

  constructor(rootDir?: string, builtinSkillsRoot?: string, settingsStore?: SettingsStore) {
    const paths = getHostPaths()
    this.rootDir = rootDir ?? join(paths.documents, 'PTNotes')
    this.builtinSkillsRoot =
      builtinSkillsRoot ?? join(paths.appRoot, 'resources', BUILTIN_SKILLS_DIR)
    this.settingsStore = settingsStore
  }

  get root(): string {
    return this.rootDir
  }

  async ensureRoot(): Promise<void> {
    await fs.mkdir(this.rootDir, { recursive: true })
  }

  async changeRootDir(newRoot: string): Promise<void> {
    const target = newRoot.trim()
    if (!target) throw new Error('New root path cannot be empty')
    if (target === this.rootDir) {
      throw new Error('New root path is the same as the current root')
    }
    if (isInside(target, this.rootDir) || isInside(this.rootDir, target)) {
      throw new Error('New root path cannot be inside the current root folder')
    }
    await fs.mkdir(target, { recursive: true })
    let entries: import('fs').Dirent[]
    try {
      entries = await fs.readdir(this.rootDir, { withFileTypes: true })
    } catch {
      entries = []
    }
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    const registry = entries.find((e) => e.isFile() && e.name === REGISTRY_FILE)
    const skills = entries.find((e) => e.isDirectory() && e.name === GLOBAL_SKILLS_DIR)
    for (const entry of dirs) {
      const dest = join(target, entry.name)
      if (await this.pathExists(dest)) throw new Error(`A folder already exists at ${dest}`)
    }
    if (registry && (await this.pathExists(join(target, registry.name)))) {
      throw new Error(`A file already exists at ${join(target, registry.name)}`)
    }
    if (skills && (await this.pathExists(join(target, skills.name)))) {
      throw new Error(`A folder already exists at ${join(target, skills.name)}`)
    }
    for (const entry of dirs) {
      await fs.rename(join(this.rootDir, entry.name), join(target, entry.name))
    }
    if (registry) {
      await fs.rename(join(this.rootDir, registry.name), join(target, registry.name))
    }
    if (skills) {
      await fs.rename(join(this.rootDir, skills.name), join(target, skills.name))
    }
    this.rootDir = target
    await this.migrateLegacyFolders()
  }

  /**
   * Move legacy per-project `chat/` and `modules/` folders into
   * `<project>/.data/` on startup. Idempotent — safe to call repeatedly.
   */
  async migrateLegacyFolders(): Promise<void> {
    await this.ensureRoot()
    const entries = await fs.readdir(this.rootDir, { withFileTypes: true })
    const projectNames = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
    for (const name of projectNames) {
      await this.migrateLegacyFolder(name, 'chat')
      await this.migrateLegacyFolder(name, 'modules')
    }
  }

  private async migrateLegacyFolder(project: string, folder: string): Promise<void> {
    const legacy = join(this.projectDir(project), folder)
    const stat = await fs.stat(legacy).catch(() => null)
    if (!stat?.isDirectory()) return
    const target = join(this.dataDir(project), folder)
    if (!(await this.pathExists(target))) {
      await fs.mkdir(this.dataDir(project), { recursive: true })
      await fs.rename(legacy, target)
      return
    }
    await mergeDir(legacy, target)
    await fs.rm(legacy, { recursive: true, force: true })
  }

  private projectDir(name: string): string {
    return join(this.rootDir, validateProjectName(name))
  }

  private notesDir(name: string): string {
    return join(this.projectDir(name), 'notes')
  }

  /** Per-project app-internal data dir (`chat`, `modules`, … live under it). */
  private dataDir(name: string): string {
    return join(this.projectDir(name), '.data')
  }

  private notesMetaPath(name: string): string {
    return join(this.dataDir(name), 'notes', 'meta.json')
  }

  private async loadNotesMeta(
    project: string
  ): Promise<Record<string, { createdAt?: number; starred?: boolean }>> {
    try {
      const raw = await fs.readFile(this.notesMetaPath(project), 'utf8')
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, { createdAt?: number; starred?: boolean }>
      }
      return {}
    } catch {
      return {}
    }
  }

  private async saveNotesMeta(
    project: string,
    meta: Record<string, { createdAt?: number; starred?: boolean }>
  ): Promise<void> {
    const dir = join(this.dataDir(project), 'notes')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(this.notesMetaPath(project), JSON.stringify(meta, null, 2), {
      encoding: 'utf8',
      mode: 0o600
    })
  }

  async setNoteStarred(project: string, noteId: string, starred: boolean): Promise<NoteMeta[]> {
    const safeId = validateNoteId(noteId)
    const meta = await this.loadNotesMeta(project)
    const entry = meta[safeId] ?? {}
    meta[safeId] = { ...entry, starred: !!starred }
    await this.saveNotesMeta(project, meta)
    return this.listNotes(project)
  }

  async searchNotes(project: string, rawQuery: string): Promise<NoteSearchMatch[]> {
    const query = rawQuery.trim()
    const out: NoteSearchMatch[] = []
    if (!query) return out
    const entries = await this.scanNoteEntries(project)
    const lowerQuery = query.toLowerCase()
    const MAX_RESULTS = 50
    const MAX_PER_FILE = 5
    const SNIPPET_RADIUS = 30
    for (const entry of entries) {
      if (out.length >= MAX_RESULTS) break
      const id = entry.id
      let content: string
      try {
        content = await fs.readFile(entry.absPath, 'utf8')
      } catch {
        continue
      }
      const lower = content.toLowerCase()
      let idx = lower.indexOf(lowerQuery)
      let count = 0
      while (idx !== -1 && count < MAX_PER_FILE && out.length < MAX_RESULTS) {
        const before = content.slice(0, idx)
        const line = before.split('\n').length
        const snippetStart = Math.max(0, idx - SNIPPET_RADIUS)
        const snippetEnd = Math.min(content.length, idx + query.length + SNIPPET_RADIUS)
        const rawSnippet = content.slice(snippetStart, snippetEnd)
        const snippetPrefix = snippetStart > 0 ? '…' : ''
        const snippetSuffix = snippetEnd < content.length ? '…' : ''
        let body = ''
        let matchStartRel = -1
        let matchEndRel = -1
        let lastWs = true
        for (let i = 0; i < rawSnippet.length; i++) {
          if (snippetStart + i === idx) matchStartRel = body.length
          if (/\s/.test(rawSnippet[i])) {
            if (!lastWs) {
              body += ' '
              lastWs = true
            }
          } else {
            body += rawSnippet[i]
            lastWs = false
          }
          if (snippetStart + i + 1 === idx + query.length) matchEndRel = body.length
        }
        body = body.replace(/\s+$/, '')
        const snippet = `${snippetPrefix}${body}${snippetSuffix}`
        if (matchStartRel < 0) matchStartRel = 0
        if (matchEndRel < 0) matchEndRel = body.length
        out.push({
          noteId: id,
          name: id,
          folder: entry.folder,
          snippet,
          line,
          matchStart: snippetPrefix.length + matchStartRel,
          matchEnd: snippetPrefix.length + matchEndRel
        })
        count++
        idx = lower.indexOf(lowerQuery, idx + query.length)
      }
    }
    return out
  }

  private invalidateNoteLinkCache(project: string): void {
    this.noteLinkCache.delete(project)
  }

  async getNoteLinks(project: string, noteId: string): Promise<NoteLinksResult> {
    const safeId = validateNoteId(noteId)
    const entries = await this.scanNoteEntries(project)
    const notes: NoteMeta[] = entries.map((entry) => ({
      id: entry.id,
      name: entry.id,
      folder: entry.folder,
      updatedAt: entry.updatedAt,
      createdAt: entry.createdAt,
      starred: false
    }))
    let cache = this.noteLinkCache.get(project)
    if (!cache) {
      cache = new Map()
      this.noteLinkCache.set(project, cache)
    }
    const seenPaths = new Set<string>()
    const refsByNote = new Map<string, ExtractedNoteLink[]>()
    for (const entry of entries) {
      seenPaths.add(entry.absPath)
      let cached = cache.get(entry.absPath)
      if (!cached || cached.mtimeMs !== entry.updatedAt) {
        let content = ''
        try {
          content = await fs.readFile(entry.absPath, 'utf8')
        } catch {
          content = ''
        }
        cached = { mtimeMs: entry.updatedAt, refs: extractNoteLinks(content) }
        cache.set(entry.absPath, cached)
      }
      refsByNote.set(entry.id, cached.refs)
    }
    for (const absPath of cache.keys()) {
      if (!seenPaths.has(absPath)) cache.delete(absPath)
    }

    const incoming = new Map<string, NoteLinkGroup>()
    const outgoing = new Map<string, NoteLinkGroup>()
    const addGroup = (
      map: Map<string, NoteLinkGroup>,
      key: string,
      group: NoteLinkGroup,
      label: string
    ): void => {
      let existing = map.get(key)
      if (!existing) {
        existing = group
        map.set(key, existing)
      }
      if (label && !existing.labels.includes(label)) existing.labels.push(label)
    }
    for (const source of entries) {
      for (const ref of refsByNote.get(source.id) ?? []) {
        const resolved = resolveNoteByName(notes, ref.target)
        const label = ref.label.trim()
        if (resolved && resolved.id === safeId && source.id !== safeId) {
          addGroup(
            incoming,
            source.id,
            { noteId: source.id, name: source.id, folder: source.folder, labels: [] },
            label
          )
        }
        if (source.id !== safeId) continue
        if (resolved) {
          addGroup(
            outgoing,
            `note:${resolved.id}`,
            { noteId: resolved.id, name: resolved.id, folder: resolved.folder, labels: [] },
            label
          )
        } else {
          addGroup(
            outgoing,
            `missing:${ref.target.toLowerCase()}`,
            { noteId: null, name: ref.target, folder: '', labels: [] },
            label
          )
        }
      }
    }
    const sortGroups = (map: Map<string, NoteLinkGroup>): NoteLinkGroup[] =>
      [...map.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || a.folder.localeCompare(b.folder)
      )
    return { incoming: sortGroups(incoming), outgoing: sortGroups(outgoing) }
  }

  private chatDir(name: string): string {
    return join(this.dataDir(name), 'chat')
  }

  private filesDir(name: string): string {
    return join(this.projectDir(name), 'files')
  }

  /** Per-project image gallery dir (`<project>/notes/images/`). */
  private galleryDir(name: string): string {
    return join(this.notesDir(name), 'images')
  }

  private modulesDir(name: string): string {
    return join(this.dataDir(name), 'modules')
  }

  /** Per-project browser screenshots dir (`<project>/.data/browser/`). */
  browserDataDir(project: string): string {
    return join(this.dataDir(project), 'browser')
  }

  /** Per-project screenshots dir (`<project>/screenshots/`). */
  screenshotsDir(project: string): string {
    return join(this.projectDir(project), 'screenshots')
  }

  /** Paths used by the project dashboard aggregator (read-only IPC layer). */
  dashboardContext(project: string): {
    projectDir: string
    kanbanPath: string
    filesDir: string
    chatDir: string
    notesDir: string
    plannerDir: string
  } {
    return {
      projectDir: this.projectDir(project),
      kanbanPath: this.kanbanPath(project),
      filesDir: this.filesDir(project),
      chatDir: this.chatDir(project),
      notesDir: this.notesDir(project),
      plannerDir: this.plannerDir(project)
    }
  }

  private plannerDir(name: string): string {
    return join(this.projectDir(name), 'planner')
  }

  private schedulePath(project: string, id: string): string {
    return join(this.plannerDir(project), `${validateScheduleId(id)}.json`)
  }

  private calendarPath(project: string): string {
    return join(this.plannerDir(project), 'calendar.json')
  }

  /** Snapshot dir for one planner schedule (`<project>/.data/snapshots/planner/<id>`). */
  private scheduleSnapshotDir(project: string, id: string): string {
    return join(this.dataDir(project), 'snapshots', 'planner', validateScheduleId(id))
  }

  /** Global skills dir (shared across all projects), next to the project registry. */
  private globalSkillsDir(): string {
    return join(this.rootDir, GLOBAL_SKILLS_DIR)
  }

  /** Per-project skills dir under the app-internal data dir. */
  private projectSkillsDir(name: string): string {
    return join(this.dataDir(name), 'skills')
  }

  /** Builtin (app-shipped, read-only) skills dir, packaged under `resources/builtin-skills`. */
  private builtinSkillsDir(): string {
    return this.builtinSkillsRoot
  }

  private skillsDir(scope: SkillScope, name: string): string {
    if (scope === 'builtin') return this.builtinSkillsDir()
    return scope === 'global' ? this.globalSkillsDir() : this.projectSkillsDir(name)
  }

  /** OpenAI skill-guide layout: each skill is a folder containing a SKILL.md manifest. */
  private skillDir(scope: SkillScope, project: string, name: string): string {
    return join(this.skillsDir(scope, project), validateNoteId(slugify(name)))
  }

  private skillManifestPath(scope: SkillScope, project: string, name: string): string {
    return join(this.skillDir(scope, project, name), 'SKILL.md')
  }

  /** Locate the manifest of a skill folder (`SKILL.md`, case-insensitive per the spec). */
  private async findSkillManifest(dir: string): Promise<string | null> {
    for (const name of ['SKILL.md', 'skill.md']) {
      const p = join(dir, name)
      if (await this.pathExists(p)) return p
    }
    return null
  }

  private chatPath(project: string, sessionId: string): string {
    return join(this.chatDir(project), `${validateNoteId(sessionId)}.json`)
  }

  private rootNotePath(project: string, noteId: string): string {
    return join(this.notesDir(project), `${validateNoteId(noteId)}.md`)
  }

  /** Absolute path of a note inside a folder (folder '' = notes root). */
  private notePathIn(project: string, folder: string, noteId: string): string {
    const safeFolder = validateFolderPath(folder)
    const dir = safeFolder
      ? join(this.notesDir(project), ...safeFolder.split('/'))
      : this.notesDir(project)
    return join(dir, `${validateNoteId(noteId)}.md`)
  }

  private kanbanDir(project: string): string {
    return join(this.projectDir(project), 'kanban')
  }

  private kanbanPath(project: string): string {
    return join(this.kanbanDir(project), 'board.json')
  }

  private kanbanArchivePath(project: string): string {
    return join(this.kanbanDir(project), 'archive.json')
  }

  private registryPath(): string {
    return join(this.rootDir, REGISTRY_FILE)
  }

  private async loadRegistry(): Promise<string[]> {
    try {
      const raw = await fs.readFile(this.registryPath(), 'utf8')
      const data = JSON.parse(raw) as { projects?: unknown } | undefined
      if (Array.isArray(data?.projects)) {
        return data.projects.filter((n): n is string => typeof n === 'string')
      }
    } catch {
      // missing or corrupt registry — treated as empty
    }
    return []
  }

  private async saveRegistry(names: string[]): Promise<void> {
    const sorted = [...new Set(names)].sort((a, b) => a.localeCompare(b))
    const data = { version: 1, projects: sorted }
    await fs.writeFile(this.registryPath(), JSON.stringify(data, null, 2), 'utf8')
  }

  private async pathExists(path: string): Promise<boolean> {
    return fs
      .access(path)
      .then(() => true)
      .catch(() => false)
  }

  /** Atomic file write: unique tmp file + rename, with best-effort tmp cleanup on failure. */
  private async atomicWrite(path: string, content: string): Promise<void> {
    const tmp = `${path}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(tmp, content, 'utf8')
      await fs.rename(tmp, path)
    } catch (err) {
      await fs.unlink(tmp).catch(() => {})
      throw err
    }
  }

  private atomicWriteJson(path: string, data: unknown): Promise<void> {
    return this.atomicWrite(path, JSON.stringify(data, null, 2))
  }

  // ---- Projects ----

  async listProjects(): Promise<Project[]> {
    await this.ensureRoot()
    const entries = await fs.readdir(this.rootDir, { withFileTypes: true })
    const onDisk = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
    const registered = await this.loadRegistry()
    const names = [...new Set([...registered, ...onDisk])]
    const projects: Project[] = []
    for (const name of names) {
      const path = this.projectDir(name)
      const exists = await this.pathExists(path)
      projects.push({
        name,
        path,
        noteCount: exists ? await this.countNotes(name) : 0,
        pathExists: exists
      })
    }
    projects.sort((a, b) => a.name.localeCompare(b.name))
    await this.saveRegistry(projects.map((p) => p.name))
    return projects
  }

  async createProject(name: string): Promise<CreateProjectResult> {
    await this.ensureRoot()
    const dir = this.projectDir(name)
    await fs.mkdir(join(dir, 'notes'), { recursive: true })
    await this.saveKanban(name, defaultBoard())
    await fs.writeFile(this.rootNotePath(name, WELCOME_ID), WELCOME_NOTE, 'utf8')
    await this.addToRegistry(name)
    return { name, path: dir, noteCount: 1, pathExists: true, welcomeCreated: true }
  }

  async recreateProject(name: string): Promise<CreateProjectResult> {
    await this.ensureRoot()
    const dir = this.projectDir(name)
    await fs.mkdir(join(dir, 'notes'), { recursive: true })
    if (!(await this.pathExists(this.kanbanPath(name)))) {
      await this.saveKanban(name, defaultBoard())
    }
    let welcomeCreated = false
    if (!(await this.pathExists(this.rootNotePath(name, WELCOME_ID)))) {
      await fs.writeFile(this.rootNotePath(name, WELCOME_ID), WELCOME_NOTE, 'utf8')
      welcomeCreated = true
    }
    await this.addToRegistry(name)
    return {
      name,
      path: dir,
      noteCount: await this.countNotes(name),
      pathExists: true,
      welcomeCreated
    }
  }

  async renameProject(oldName: string, newName: string): Promise<Project> {
    await fs.rename(this.projectDir(oldName), this.projectDir(newName))
    const registered = await this.loadRegistry()
    const idx = registered.indexOf(oldName)
    if (idx !== -1) {
      registered[idx] = newName
    } else {
      registered.push(newName)
    }
    await this.saveRegistry(registered)
    return {
      name: newName,
      path: this.projectDir(newName),
      noteCount: await this.countNotes(newName),
      pathExists: true
    }
  }

  async deleteProject(name: string): Promise<void> {
    await fs.rm(this.projectDir(name), { recursive: true, force: true })
    const registered = await this.loadRegistry()
    const next = registered.filter((n) => n !== name)
    if (next.length !== registered.length) {
      await this.saveRegistry(next)
    }
  }

  private async addToRegistry(name: string): Promise<void> {
    const registered = await this.loadRegistry()
    if (!registered.includes(name)) {
      registered.push(name)
      await this.saveRegistry(registered)
    }
  }

  // ---- Notes ----

  private async scanNoteEntries(
    project: string
  ): Promise<
    Array<{ id: string; folder: string; absPath: string; updatedAt: number; createdAt: number }>
  > {
    const root = this.notesDir(project)
    const out: Array<{
      id: string
      folder: string
      absPath: string
      updatedAt: number
      createdAt: number
    }> = []
    const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
      let entries: Dirent[]
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        if (entry.isDirectory()) {
          if (!rel && entry.name.toLowerCase() === NOTE_IMAGES_DIR) continue
          if (depth >= MAX_NOTE_FOLDER_DEPTH) continue
          await walk(join(dir, entry.name), rel ? `${rel}/${entry.name}` : entry.name, depth + 1)
          continue
        }
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue
        const id = entry.name.slice(0, -3)
        if (!id) continue
        const absPath = join(dir, entry.name)
        let updatedAt = 0
        let createdAt = 0
        try {
          const st = await fs.stat(absPath)
          updatedAt = st.mtimeMs
          createdAt = st.birthtimeMs && st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs
        } catch {
          // ignore vanished files
        }
        out.push({ id, folder: rel, absPath, updatedAt, createdAt })
      }
    }
    await walk(root, '', 0)
    // Note ids are globally unique; if an external edit creates duplicates, the
    // root-most / alphabetically first file wins deterministically.
    const seen = new Set<string>()
    const unique: typeof out = []
    for (const entry of out) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      unique.push(entry)
    }
    return unique
  }

  private async scanFolders(project: string): Promise<string[]> {
    const root = this.notesDir(project)
    const out: string[] = []
    const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
      let entries: Dirent[]
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of entries) {
        if (entry.name.startsWith('.') || !entry.isDirectory()) continue
        if (!rel && entry.name.toLowerCase() === NOTE_IMAGES_DIR) continue
        if (depth >= MAX_NOTE_FOLDER_DEPTH) continue
        const path = rel ? `${rel}/${entry.name}` : entry.name
        out.push(path)
        await walk(join(dir, entry.name), path, depth + 1)
      }
    }
    await walk(root, '', 0)
    return out
  }

  private setCachedLocation(project: string, id: string, folder: string): void {
    let index = this.noteLocations.get(project)
    if (!index) {
      index = new Map()
      this.noteLocations.set(project, index)
    }
    index.set(id, normalizeFolderPath(folder))
  }

  private async refreshNoteIndex(project: string): Promise<Map<string, string>> {
    const entries = await this.scanNoteEntries(project)
    const index = new Map<string, string>()
    for (const entry of entries) index.set(entry.id, entry.folder)
    this.noteLocations.set(project, index)
    return index
  }

  /** Locate a note file inside whichever folder currently holds it. */
  private async locateNote(
    project: string,
    noteId: string
  ): Promise<{ id: string; folder: string; absPath: string } | null> {
    const safeId = validateNoteId(noteId)
    let index = this.noteLocations.get(project)
    if (index?.has(safeId)) {
      const folder = index.get(safeId) ?? ''
      const absPath = this.notePathIn(project, folder, safeId)
      try {
        await fs.access(absPath)
        return { id: safeId, folder, absPath }
      } catch {
        // stale cache — rescan below
      }
    }
    index = await this.refreshNoteIndex(project)
    if (!index.has(safeId)) return null
    const folder = index.get(safeId) ?? ''
    return { id: safeId, folder, absPath: this.notePathIn(project, folder, safeId) }
  }

  private async countNotes(project: string): Promise<number> {
    return (await this.scanNoteEntries(project)).length
  }

  async listNotes(project: string): Promise<NoteMeta[]> {
    const entries = await this.scanNoteEntries(project)
    const meta = await this.loadNotesMeta(project)
    const metaDirty: Record<string, { createdAt?: number; starred?: boolean }> = { ...meta }
    let dirty = false
    const notes: NoteMeta[] = []
    const index = new Map<string, string>()
    for (const entry of entries) {
      const id = entry.id
      index.set(id, entry.folder)
      let createdAt = entry.createdAt
      let updatedAt = entry.updatedAt
      const stored = metaDirty[id]
      if (stored?.createdAt && stored.createdAt > 0) {
        createdAt = stored.createdAt
      } else if (createdAt > 0) {
        metaDirty[id] = { ...stored, createdAt }
        dirty = true
      } else {
        createdAt = updatedAt
      }
      if (!updatedAt) updatedAt = createdAt
      const starred = !!(stored && stored.starred)
      notes.push({ id, name: id, folder: entry.folder, updatedAt, createdAt, starred })
    }
    this.noteLocations.set(project, index)
    if (dirty) {
      await this.saveNotesMeta(project, metaDirty).catch(() => {})
    }
    notes.sort((a, b) => a.name.localeCompare(b.name) || a.folder.localeCompare(b.folder))
    return notes
  }

  async listFolders(project: string): Promise<NoteFolder[]> {
    const paths = await this.scanFolders(project)
    return paths.map((path) => ({
      path,
      name: folderBaseName(path),
      parent: folderParent(path)
    }))
  }

  async createFolder(project: string, parent: string, name: string): Promise<NoteFolder[]> {
    return this.withNoteLock(project, async () => {
      const path = joinFolderPath(parent, name)
      const abs = join(this.notesDir(project), ...path.split('/'))
      if (await this.pathExists(abs)) throw new Error(`Folder "${path}" already exists`)
      await fs.mkdir(abs, { recursive: true })
      return this.listFolders(project)
    })
  }

  async renameFolder(project: string, folder: string, newName: string): Promise<NoteFolder[]> {
    return this.withNoteLock(project, async () => {
      const oldPath = validateFolderPath(folder)
      if (!oldPath) throw new Error('Cannot rename the notes root')
      const newPath = joinFolderPath(folderParent(oldPath), newName)
      if (newPath === oldPath) return this.listFolders(project)
      const oldAbs = join(this.notesDir(project), ...oldPath.split('/'))
      const newAbs = join(this.notesDir(project), ...newPath.split('/'))
      if (await this.pathExists(newAbs)) throw new Error(`Folder "${newPath}" already exists`)
      this.invalidateNoteLinkCache(project)
      await fs.rename(oldAbs, newAbs)
      await this.refreshNoteIndex(project)
      return this.listFolders(project)
    })
  }

  async deleteFolder(project: string, folder: string): Promise<void> {
    return this.withNoteLock(project, async () => {
      const safeFolder = validateFolderPath(folder)
      if (!safeFolder) throw new Error('Cannot delete the notes root')
      const entries = await this.scanNoteEntries(project)
      this.invalidateNoteLinkCache(project)
      const removedIds = entries
        .filter((e) => e.folder === safeFolder || e.folder.startsWith(`${safeFolder}/`))
        .map((e) => e.id)
      const abs = join(this.notesDir(project), ...safeFolder.split('/'))
      await fs.rm(abs, { recursive: true, force: true })
      if (removedIds.length) {
        const meta = await this.loadNotesMeta(project)
        let changed = false
        for (const id of removedIds) {
          if (meta[id]) {
            delete meta[id]
            changed = true
          }
        }
        if (changed) await this.saveNotesMeta(project, meta)
      }
      await this.refreshNoteIndex(project)
    })
  }

  async readNote(project: string, noteId: string): Promise<string> {
    const located = await this.locateNote(project, noteId)
    if (!located) return ''
    try {
      return await fs.readFile(located.absPath, 'utf8')
    } catch {
      return ''
    }
  }

  /**
   * Export payload for a note: the markdown alone, or a zip holding it plus
   * every existing gallery image it references.
   */
  async buildNoteExport(project: string, noteId: string): Promise<NoteExportPayload> {
    const safeId = validateNoteId(noteId)
    const located = await this.locateNote(project, safeId)
    if (!located) throw new Error(`Note "${safeId}" not found`)
    const markdown = await fs.readFile(located.absPath, 'utf8')
    const notesDir = this.notesDir(project)
    const images: { ref: string; data: Buffer }[] = []
    for (const ref of extractNoteImageRefs(markdown, located.folder)) {
      const abs = resolve(notesDir, ref)
      if (!isInside(notesDir, abs) || !isImageFile(abs)) continue
      const stat = await fs.stat(abs).catch(() => null)
      if (!stat?.isFile()) continue
      images.push({ ref, data: await fs.readFile(abs) })
    }
    if (images.length === 0) {
      return {
        data: Buffer.from(markdown, 'utf8'),
        fileName: `${safeId}.md`,
        mime: 'text/markdown; charset=utf-8'
      }
    }
    const zip = new JSZip()
    const flatMarkdown = located.folder
      ? rewriteNoteImageRefs(markdown, located.folder, '')
      : markdown
    zip.file(`${safeId}.md`, flatMarkdown)
    for (const image of images) zip.file(image.ref, image.data)
    const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    return { data, fileName: `${safeId}.zip`, mime: 'application/zip' }
  }

  /**
   * Serialize per-project note operations: chat tools, module runs and the UI
   * editor all write the same note files. Non-reentrant — wrapped bodies must
   * use the raw writeNote, never the public saveNote.
   */
  private withNoteLock<T>(project: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.noteLocks.get(project) ?? Promise.resolve()
    const run = prev.then(fn)
    this.noteLocks.set(
      project,
      run.then(
        () => undefined,
        () => undefined
      )
    )
    return run
  }

  async saveNote(project: string, noteId: string, content: string): Promise<void> {
    return this.withNoteLock(project, () => this.writeNote(project, noteId, content))
  }

  private async writeNote(project: string, noteId: string, content: string): Promise<void> {
    const located = await this.locateNote(project, noteId)
    const safeId = validateNoteId(noteId)
    this.invalidateNoteLinkCache(project)
    if (located) {
      await this.atomicWrite(located.absPath, content)
      return
    }
    await fs.mkdir(this.notesDir(project), { recursive: true })
    await this.atomicWrite(this.rootNotePath(project, safeId), content)
    this.setCachedLocation(project, safeId, '')
  }

  async createNote(project: string, title: string, folder = ''): Promise<NoteMeta> {
    return this.withNoteLock(project, async () => {
      const safeFolder = validateFolderPath(folder)
      const base = slugify(title)
      const id = await this.uniqueNoteId(project, base)
      const now = Date.now()
      const target = this.notePathIn(project, safeFolder, id)
      this.invalidateNoteLinkCache(project)
      await fs.mkdir(join(target, '..'), { recursive: true })
      await this.atomicWrite(target, `# ${id}\n\n`)
      const meta = await this.loadNotesMeta(project)
      meta[id] = { ...(meta[id] ?? {}), createdAt: now, starred: false }
      await this.saveNotesMeta(project, meta)
      this.setCachedLocation(project, id, safeFolder)
      return { id, name: id, folder: safeFolder, updatedAt: now, createdAt: now, starred: false }
    })
  }

  /** Write content to a note, creating the file when missing (atomic find-or-create). */
  async upsertNote(
    project: string,
    noteId: string,
    content: string,
    folder = ''
  ): Promise<{ id: string; action: 'created' | 'updated' }> {
    return this.withNoteLock(project, async () => {
      const safeId = validateNoteId(noteId)
      const safeFolder = validateFolderPath(folder)
      const located = await this.locateNote(project, safeId)
      const target = located ? located.absPath : this.notePathIn(project, safeFolder, safeId)
      const action = located ? ('updated' as const) : ('created' as const)
      if (!located) await fs.mkdir(join(target, '..'), { recursive: true })
      this.invalidateNoteLinkCache(project)
      await this.atomicWrite(target, content)
      if (!located) {
        this.setCachedLocation(project, safeId, safeFolder)
        const meta = await this.loadNotesMeta(project)
        if (!meta[safeId]?.createdAt) {
          meta[safeId] = {
            ...(meta[safeId] ?? {}),
            createdAt: Date.now(),
            starred: !!meta[safeId]?.starred
          }
          await this.saveNotesMeta(project, meta)
        }
      }
      return { id: safeId, action }
    })
  }

  /**
   * Run fn with exclusive access to a note's content: fn receives the current
   * content and returns the replacement (null = leave the note untouched).
   */
  async withNote(
    project: string,
    noteId: string,
    fn: (raw: string) => string | null
  ): Promise<void> {
    return this.withNoteLock(project, async () => {
      const located = await this.locateNote(project, noteId)
      if (!located) throw new Error(`Note "${noteId}" not found`)
      const raw = await fs.readFile(located.absPath, 'utf8')
      const out = fn(raw)
      if (out !== null && out !== raw) await this.atomicWrite(located.absPath, out)
    })
  }

  async renameNote(project: string, noteId: string, newTitle: string): Promise<NoteRenameResult> {
    return this.withNoteLock(project, async () => {
      const safeId = validateNoteId(noteId)
      const located = await this.locateNote(project, safeId)
      if (!located) throw new Error(`Note "${safeId}" not found`)
      const base = slugify(newTitle)
      const newId = await this.uniqueNoteId(project, base, safeId)
      const targetPath = this.notePathIn(project, located.folder, newId)
      this.invalidateNoteLinkCache(project)
      await fs.rename(located.absPath, targetPath)
      const updated = await this.rewriteNoteReferences(project, safeId, newId)
      this.noteLocations.get(project)?.delete(safeId)
      const now = Date.now()
      let createdAt = now
      let starred = false
      const meta = await this.loadNotesMeta(project)
      const existing = meta[safeId]
      if (existing) {
        if (existing.createdAt) createdAt = existing.createdAt
        if (existing.starred) starred = existing.starred
        delete meta[safeId]
      }
      meta[newId] = { createdAt, starred }
      await this.saveNotesMeta(project, meta)
      this.setCachedLocation(project, newId, located.folder)
      let updatedAt = now
      try {
        updatedAt = (await fs.stat(targetPath)).mtimeMs || now
      } catch {
        // ignore
      }
      return {
        note: { id: newId, name: newId, folder: located.folder, updatedAt, createdAt, starred },
        updated
      }
    })
  }

  /** Analyze what a note move would update (image links inside the moved note). */
  async analyzeNoteMove(
    project: string,
    noteId: string,
    toFolder: string
  ): Promise<NoteMoveAnalysis> {
    const safeId = validateNoteId(noteId)
    const safeTo = validateFolderPath(toFolder)
    const located = await this.locateNote(project, safeId)
    if (!located) throw new Error(`Note "${safeId}" not found`)
    const raw = await fs.readFile(located.absPath, 'utf8')
    const imageLinks: { from: string; to: string }[] = []
    for (const ref of extractNoteImageRefs(raw, located.folder)) {
      const from = relativeImageSrc(located.folder, ref)
      const to = relativeImageSrc(safeTo, ref)
      if (from !== to) imageLinks.push({ from, to })
    }
    const meta = await this.loadNotesMeta(project)
    const movedNote: NoteMeta = {
      id: located.id,
      name: located.id,
      folder: located.folder,
      updatedAt: 0,
      createdAt: meta[located.id]?.createdAt ?? 0,
      starred: !!meta[located.id]?.starred
    }
    try {
      const st = await fs.stat(located.absPath)
      movedNote.updatedAt = st.mtimeMs
      if (!movedNote.createdAt) movedNote.createdAt = st.birthtimeMs || st.mtimeMs
    } catch {
      // ignore
    }
    return { note: movedNote, toFolder: safeTo, imageLinks }
  }

  async moveNote(
    project: string,
    noteId: string,
    toFolder: string,
    options?: { update?: boolean }
  ): Promise<NoteMoveResult> {
    return this.withNoteLock(project, async () => {
      const safeId = validateNoteId(noteId)
      const safeTo = validateFolderPath(toFolder)
      const located = await this.locateNote(project, safeId)
      if (!located) throw new Error(`Note "${safeId}" not found`)
      const oldFolder = located.folder
      const update = options?.update !== false
      if (oldFolder === safeTo) {
        const meta = await this.loadNotesMeta(project)
        const st = await fs.stat(located.absPath).catch(() => null)
        return {
          note: {
            id: safeId,
            name: safeId,
            folder: oldFolder,
            updatedAt: st?.mtimeMs ?? 0,
            createdAt: meta[safeId]?.createdAt ?? 0,
            starred: !!meta[safeId]?.starred
          },
          updated: [],
          imagesUpdated: 0
        }
      }
      const destPath = this.notePathIn(project, safeTo, safeId)
      if (await this.pathExists(destPath)) {
        throw new Error(`A note named "${safeId}" already exists in that folder`)
      }
      await fs.mkdir(join(destPath, '..'), { recursive: true })
      const rawMoved = await fs.readFile(located.absPath, 'utf8')
      this.invalidateNoteLinkCache(project)
      await fs.rename(located.absPath, destPath)
      const updated: string[] = []
      let imagesUpdated = 0
      if (update) {
        // Only the moved note's relative image paths depend on folder depth.
        // Note references resolve globally by unique note id, so they stay as-is.
        const movedNext = rewriteNoteImageRefs(rawMoved, oldFolder, safeTo, oldFolder)
        if (movedNext !== rawMoved) {
          imagesUpdated = extractNoteImageRefs(rawMoved, oldFolder).filter(
            (ref) => relativeImageSrc(oldFolder, ref) !== relativeImageSrc(safeTo, ref)
          ).length
          await this.atomicWrite(destPath, movedNext)
          updated.push(safeId)
        }
      }
      this.setCachedLocation(project, safeId, safeTo)
      const meta = await this.loadNotesMeta(project)
      const st = await fs.stat(destPath).catch(() => null)
      return {
        note: {
          id: safeId,
          name: safeId,
          folder: safeTo,
          updatedAt: st?.mtimeMs ?? Date.now(),
          createdAt: meta[safeId]?.createdAt ?? (st?.birthtimeMs || Date.now()),
          starred: !!meta[safeId]?.starred
        },
        updated,
        imagesUpdated
      }
    })
  }

  /** Rewrite `[[old]]` / `[label](old.md)` references after a note rename. */
  private async rewriteNoteReferences(
    project: string,
    oldId: string,
    newId: string
  ): Promise<string[]> {
    const entries = await this.scanNoteEntries(project)
    const updated: string[] = []
    for (const entry of entries) {
      let content: string
      try {
        content = await fs.readFile(entry.absPath, 'utf8')
      } catch {
        continue
      }
      const next = rewriteNoteLinks(content, oldId, newId)
      if (next === content) continue
      await this.atomicWrite(entry.absPath, next)
      updated.push(entry.id)
    }
    return updated
  }

  async deleteNote(project: string, noteId: string): Promise<void> {
    return this.withNoteLock(project, async () => {
      const safeId = validateNoteId(noteId)
      const located = await this.locateNote(project, safeId)
      this.invalidateNoteLinkCache(project)
      if (located) await fs.unlink(located.absPath).catch(() => {})
      const index = this.noteLocations.get(project)
      if (index) index.delete(safeId)
      const meta = await this.loadNotesMeta(project)
      if (meta[safeId]) {
        delete meta[safeId]
        await this.saveNotesMeta(project, meta)
      }
    })
  }

  async revealNoteInFolder(project: string, noteId: string): Promise<void> {
    const located = await this.locateNote(project, noteId)
    if (located) getPlatform().reveal(located.absPath)
  }

  async revealScheduleInFolder(project: string, id: string): Promise<void> {
    getPlatform().reveal(this.schedulePath(project, id))
  }

  // ---- Skills ----

  /** List global + project + builtin skills (folders with a SKILL.md manifest + `description:` front-matter). */
  async listSkills(project: string): Promise<SkillList> {
    const [global, projectSkills, builtin] = await Promise.all([
      this.readSkillsDir(this.globalSkillsDir(), 'global'),
      this.readSkillsDir(this.projectSkillsDir(project), 'project'),
      this.readSkillsDir(this.builtinSkillsDir(), 'builtin')
    ])
    return { global, project: projectSkills, builtin }
  }

  /**
   * User enable/disable choices for builtin skills, loaded once from the settings store
   * (and cached). Without a store (tests) the choices stay empty.
   */
  private async ensureBuiltinOverrides(): Promise<Record<string, boolean>> {
    if (!this.builtinOverridesLoaded) {
      this.builtinOverridesLoaded = true
      if (this.settingsStore) {
        const settings = await this.settingsStore.load()
        this.builtinOverrides = settings.builtinSkillOverrides ?? {}
      }
    }
    return this.builtinOverrides
  }

  /** Effective enabled flag: a user override wins over the developer's front-matter default. */
  private async applyBuiltinOverride(name: string, defaultEnabled: boolean): Promise<boolean> {
    const overrides = await this.ensureBuiltinOverrides()
    return Object.prototype.hasOwnProperty.call(overrides, name) ? overrides[name] : defaultEnabled
  }

  private async readSkillsDir(dir: string, scope: SkillScope): Promise<SkillMeta[]> {
    let entries: import('fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    const skills: SkillMeta[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const manifest = await this.findSkillManifest(join(dir, entry.name))
      if (!manifest) continue
      const raw = await fs.readFile(manifest, 'utf8').catch(() => '')
      skills.push({
        scope,
        name: entry.name,
        description: parseSkillDescription(raw),
        enabled:
          scope === 'builtin'
            ? await this.applyBuiltinOverride(entry.name, parseSkillEnabled(raw))
            : parseSkillEnabled(raw)
      })
    }
    skills.sort((a, b) => a.name.localeCompare(b.name))
    return skills
  }

  async readSkill(project: string, scope: SkillScope, name: string): Promise<SkillContent | null> {
    try {
      const raw = await fs.readFile(this.skillManifestPath(scope, project, name), 'utf8')
      const slug = slugify(name)
      return {
        scope,
        name: slug,
        description: parseSkillDescription(raw),
        enabled:
          scope === 'builtin'
            ? await this.applyBuiltinOverride(slug, parseSkillEnabled(raw))
            : parseSkillEnabled(raw),
        content: stripSkillFrontMatter(raw).trim()
      }
    } catch {
      return null
    }
  }

  /**
   * Read a sibling file inside a skill's folder, referenced from its SKILL.md via a
   * relative link (e.g. `[FORMAT.md](./FORMAT.md)`, `[DOC.md](./doc/DOC.md)`). Only
   * relative paths that resolve within the skill folder are allowed; anything escaping
   * (traversal) or absolute is refused.
   */
  async readSkillFile(
    project: string,
    scope: SkillScope,
    skill: string,
    relPath: string
  ): Promise<{ path: string; content: string; absolutePath: string } | null> {
    if (scope !== 'global' && scope !== 'project' && scope !== 'builtin') return null
    const rel = relPath.replaceAll('\\', '/')
    if (!rel || rel.startsWith('/')) return null
    const base = this.skillDir(scope, project, skill)
    const full = resolve(base, rel)
    const relToBase = relative(base, full)
    if (
      !relToBase ||
      relToBase === '..' ||
      relToBase.startsWith(`..${sep}`) ||
      isAbsolute(relToBase)
    ) {
      return null
    }
    try {
      const stat = await fs.stat(full)
      if (!stat.isFile()) return null
      return { path: rel, content: await fs.readFile(full, 'utf8'), absolutePath: full }
    } catch {
      return null
    }
  }

  /** Upsert a skill: folder `<name>/SKILL.md` with OpenAI skill-guide front-matter. Builtin skills are read-only. */
  async saveSkill(
    project: string,
    scope: SkillScope,
    name: string,
    input: { description: string; content: string; enabled?: boolean }
  ): Promise<SkillMeta> {
    if (scope === 'builtin') throw new Error('Builtin skills are read-only')
    const slug = slugify(name)
    const dir = this.skillDir(scope, project, slug)
    await fs.mkdir(dir, { recursive: true })
    const enabled = input.enabled ?? true
    await fs.writeFile(
      join(dir, 'SKILL.md'),
      renderSkillFile(slug, input.description ?? '', input.content ?? '', enabled),
      'utf8'
    )
    return {
      scope,
      name: slug,
      description: (input.description ?? '').trim(),
      enabled
    }
  }

  async deleteSkill(project: string, scope: SkillScope, name: string): Promise<boolean> {
    if (scope === 'builtin') throw new Error('Builtin skills are read-only')
    const dir = this.skillDir(scope, project, name)
    if (!(await this.pathExists(dir))) return false
    await fs.rm(dir, { recursive: true, force: true })
    return true
  }

  /** Toggle whether a skill is offered to the AI, preserving its description and content. Builtin skills are read-only. */
  async setSkillEnabled(
    project: string,
    scope: SkillScope,
    name: string,
    enabled: boolean
  ): Promise<SkillMeta> {
    if (scope === 'builtin') throw new Error('Builtin skills are read-only')
    const existing = await this.readSkill(project, scope, name)
    if (!existing) throw new Error(`Skill "${name}" (${scope}) not found`)
    return this.saveSkill(project, scope, existing.name, {
      description: existing.description,
      content: existing.content,
      enabled
    })
  }

  /**
   * Toggle a builtin (app-shipped, read-only) skill. The choice is persisted in the
   * settings store (`builtinSkillOverrides`), never written to the packaged SKILL.md.
   */
  async setBuiltinSkillEnabled(name: string, enabled: boolean): Promise<SkillMeta> {
    const slug = slugify(name)
    const meta = await this.readSkill('', 'builtin', slug)
    if (!meta) throw new Error(`Builtin skill "${slug}" not found`)
    const overrides = await this.ensureBuiltinOverrides()
    overrides[slug] = enabled
    if (this.settingsStore) {
      const settings = await this.settingsStore.load()
      settings.builtinSkillOverrides = {
        ...(settings.builtinSkillOverrides ?? {}),
        [slug]: enabled
      }
      await this.settingsStore.save(settings)
    }
    return { ...meta, enabled }
  }

  /** Move a skill between scopes, relocating its whole folder. Builtin skills are read-only. */
  async moveSkill(
    project: string,
    fromScope: SkillScope,
    name: string,
    toScope: SkillScope
  ): Promise<SkillMeta> {
    if (fromScope === 'builtin' || toScope === 'builtin') {
      throw new Error('Builtin skills are read-only')
    }
    const slug = slugify(name)
    const fromDir = this.skillDir(fromScope, project, name)
    const toDir = this.skillDir(toScope, project, slug)
    if (fromDir === toDir) {
      const meta = await this.readSkill(project, fromScope, slug)
      if (!meta) throw new Error(`Skill "${slug}" (${fromScope}) not found`)
      return meta
    }
    if (!(await this.pathExists(fromDir))) {
      throw new Error(`Skill "${slug}" (${fromScope}) not found`)
    }
    if (await this.pathExists(toDir)) {
      throw new Error(`Skill "${slug}" already exists in ${toScope} skills`)
    }
    await fs.mkdir(this.skillsDir(toScope, project), { recursive: true })
    await fs.rename(fromDir, toDir)
    const moved = await this.readSkill(project, toScope, slug)
    if (!moved) throw new Error(`Skill "${slug}" not found after moving`)
    return moved
  }

  /** Prompt block listing enabled skills (global + project + builtin) for the system prompt. Disabled skills are excluded. */
  async renderSkillsIndex(project: string): Promise<string> {
    const { global, project: projectSkills, builtin } = await this.listSkills(project)
    const lines: string[] = []
    const enabledGlobal = global.filter((s) => s.enabled)
    const enabledProject = projectSkills.filter((s) => s.enabled)
    const enabledBuiltin = builtin.filter((s) => s.enabled)
    if (enabledGlobal.length > 0) {
      lines.push('Global skills:')
      for (const s of enabledGlobal)
        lines.push(`- ${s.name} — ${s.description || '(no description)'}`)
    }
    if (enabledProject.length > 0) {
      lines.push('Project skills:')
      for (const s of enabledProject)
        lines.push(`- ${s.name} — ${s.description || '(no description)'}`)
    }
    if (enabledBuiltin.length > 0) {
      lines.push('Builtin skills:')
      for (const s of enabledBuiltin)
        lines.push(`- ${s.name} — ${s.description || '(no description)'}`)
    }
    return lines.join('\n')
  }

  async listChatSessions(project: string): Promise<ChatSessionMeta[]> {
    const dir = this.chatDir(project)
    let entries: string[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      return []
    }
    const sessions: ChatSessionMeta[] = []
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry.endsWith('.trace.json')) continue
      const sessionId = entry.slice(0, -5)
      let meta: Pick<ChatSessionMeta, 'createdAt' | 'updatedAt' | 'messageCount' | 'title'> | null =
        null
      try {
        const thread = JSON.parse(await fs.readFile(join(dir, entry), 'utf8')) as ChatThread
        meta = {
          createdAt: thread.createdAt,
          updatedAt: thread.updatedAt,
          messageCount: thread.messages.length,
          title: thread.title?.trim() || deriveTitle(thread)
        }
      } catch {
        // ignore corrupt file
      }
      sessions.push({
        sessionId,
        project,
        createdAt: meta?.createdAt ?? 0,
        updatedAt: meta?.updatedAt ?? 0,
        messageCount: meta?.messageCount ?? 0,
        title: meta?.title ?? 'Untitled chat'
      })
    }
    sessions.sort((a, b) => b.updatedAt - a.updatedAt)
    return sessions
  }

  async readChat(project: string, sessionId: string): Promise<ChatThread> {
    const path = this.chatPath(project, sessionId)
    try {
      const raw = await fs.readFile(path, 'utf8')
      const thread = JSON.parse(raw) as ChatThread
      if (!Array.isArray(thread.messages)) throw new Error('Invalid chat thread')
      return thread
    } catch {
      return { sessionId, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }
    }
  }

  async writeChat(project: string, thread: ChatThread): Promise<void> {
    await fs.mkdir(this.chatDir(project), { recursive: true })
    await this.atomicWriteJson(this.chatPath(project, thread.sessionId), thread)
  }

  async renameChat(project: string, sessionId: string, title: string): Promise<void> {
    const thread = await this.readChat(project, sessionId)
    thread.title = title.trim() || thread.title
    thread.updatedAt = Date.now()
    await this.writeChat(project, thread)
  }

  async deleteChat(project: string, sessionId: string): Promise<void> {
    await fs.unlink(this.chatPath(project, sessionId)).catch(() => {})
    await this.deleteChatTrace(project, sessionId)
  }

  async deleteProjectChatDir(project: string): Promise<void> {
    await fs.rm(this.chatDir(project), { recursive: true, force: true })
  }

  // ---- Chat raw AI trace (<project>/.data/chat/<sessionId>.trace.jsonl, append-only) ----

  chatTracePath(project: string, sessionId: string): string {
    return join(this.chatDir(project), `${validateNoteId(sessionId)}.trace.jsonl`)
  }

  legacyChatTracePath(project: string, sessionId: string): string {
    return join(this.chatDir(project), `${validateNoteId(sessionId)}.trace.json`)
  }

  async appendChatTrace(
    project: string,
    sessionId: string,
    header: AiTraceHeader,
    lines: string[]
  ): Promise<void> {
    await fs.mkdir(this.chatDir(project), { recursive: true })
    await appendTraceFile(
      this.chatTracePath(project, sessionId),
      this.legacyChatTracePath(project, sessionId),
      header,
      lines
    )
  }

  /** Entry count (for monotonic `seq`) + whether a `system` entry already exists (the
   * system prompt is traced only once per trace file). */
  async chatTraceMeta(
    project: string,
    sessionId: string
  ): Promise<{ count: number; hasSystem: boolean }> {
    return traceMeta(
      this.chatTracePath(project, sessionId),
      this.legacyChatTracePath(project, sessionId)
    )
  }

  async readChatTrace(project: string, sessionId: string): Promise<AiTraceFile | null> {
    return readTraceFile(
      this.chatTracePath(project, sessionId),
      this.legacyChatTracePath(project, sessionId)
    )
  }

  async deleteChatTrace(project: string, sessionId: string): Promise<void> {
    await fs.unlink(this.chatTracePath(project, sessionId)).catch(() => {})
    await fs.unlink(this.legacyChatTracePath(project, sessionId)).catch(() => {})
  }

  /** Stored file name for a chat-drop import: content-derived extension, slugified stem. */
  private uploadFileName(original: string, kind: FileKind): { base: string; ext: string } {
    const originalExt = extname(original)
    const stem = originalExt ? original.slice(0, -originalExt.length) : original
    const base = slugify(stem)
    let ext: string
    if (kind === 'pdf') {
      ext = '.pdf'
    } else if (kind === 'excel') {
      ext = originalExt.toLowerCase()
    } else if (kind === 'docx') {
      ext = '.docx'
    } else if (kind === 'text') {
      ext = originalExt.toLowerCase() || '.txt'
    } else {
      throw new Error(
        `Unsupported file: "${original}" is a binary file. Only PDF, Word (.docx), Excel (.xlsx/.xlsm) and text files can be added.`
      )
    }
    return { base, ext }
  }

  async copyFileToProject(project: string, sourcePath: string, fileName?: string): Promise<string> {
    const dir = this.filesDir(project)
    await fs.mkdir(dir, { recursive: true })
    const original = fileName || basename(sourcePath)
    const kind = await detectFileKind(sourcePath)
    const { base, ext } = this.uploadFileName(original, kind)
    const name = `${base}${ext}`

    const srcSize = (await fs.stat(sourcePath)).size
    const srcHash = await hashFile(sourcePath)

    for (const f of await fs.readdir(dir).catch(() => [])) {
      if (f !== name) continue
      const p = join(dir, f)
      const st = await fs.stat(p).catch(() => null)
      if (st && st.size === srcSize && (await hashFile(p)) === srcHash) {
        return p
      }
    }

    let candidate = name
    let i = 2
    while (await this.pathExists(join(dir, candidate))) {
      candidate = `${base}-${i++}${ext}`
    }
    const dest = join(dir, candidate)
    await fs.copyFile(sourcePath, dest)
    return dest
  }

  /** Chat-drop import from an in-memory buffer (web UI has no dropped-file paths). */
  async copyBufferToProject(project: string, data: Uint8Array, fileName: string): Promise<string> {
    const dir = this.filesDir(project)
    await fs.mkdir(dir, { recursive: true })
    const kind = detectFileKindFromBuffer(data, fileName)
    const { base, ext } = this.uploadFileName(fileName, kind)
    const name = `${base}${ext}`
    const srcSize = data.byteLength
    const srcHash = createHash('sha256').update(data).digest('hex')

    for (const f of await fs.readdir(dir).catch(() => [])) {
      if (f !== name) continue
      const p = join(dir, f)
      const st = await fs.stat(p).catch(() => null)
      if (st && st.size === srcSize && (await hashFile(p)) === srcHash) {
        return p
      }
    }

    let candidate = name
    let i = 2
    while (await this.pathExists(join(dir, candidate))) {
      candidate = `${base}-${i++}${ext}`
    }
    const dest = join(dir, candidate)
    await fs.writeFile(dest, data)
    return dest
  }

  /**
   * Copy an image into the gallery (`<project>/notes/images/`) as
   * `<hash16>-<name>.<ext>`. An identical file (same content + name) already
   * in the gallery is reused instead of copied. Returns the stored name.
   */
  async importGalleryImage(
    project: string,
    sourcePath: string,
    fileName?: string
  ): Promise<string> {
    const original = fileName || basename(sourcePath)
    const rawExt = extname(original)
    if (!isImageFile(original) || !rawExt) {
      throw new Error(`Unsupported image: "${original}"`)
    }
    const dir = this.galleryDir(project)
    await fs.mkdir(dir, { recursive: true })
    const ext = rawExt.toLowerCase()
    const stem = original.slice(0, original.length - rawExt.length)
    const hash = (await hashFile(sourcePath)).slice(0, 16)
    const name = `${hash}-${slugify(stem)}${ext}`
    const dest = join(dir, name)
    if (await this.pathExists(dest)) return name
    await fs.copyFile(sourcePath, dest)
    return name
  }

  /** Gallery import for in-memory data (e.g. clipboard images with no file path). */
  async importGalleryImageData(
    project: string,
    fileName: string,
    data: Uint8Array
  ): Promise<string> {
    const rawExt = extname(fileName)
    if (!isImageFile(fileName) || !rawExt) {
      throw new Error(`Unsupported image: "${fileName}"`)
    }
    const dir = this.galleryDir(project)
    await fs.mkdir(dir, { recursive: true })
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 16)
    const name = `${hash}-${slugify(fileName.slice(0, fileName.length - rawExt.length))}${rawExt.toLowerCase()}`
    const dest = join(dir, name)
    if (await this.pathExists(dest)) return name
    await fs.writeFile(dest, data)
    return name
  }

  /** All images in the gallery, newest first. */
  async listGalleryImages(project: string): Promise<GalleryImage[]> {
    const dir = this.galleryDir(project)
    const entries = await fs.readdir(dir).catch(() => [] as string[])
    const out: GalleryImage[] = []
    for (const name of entries) {
      if (name.startsWith('.') || !isImageFile(name)) continue
      const st = await fs.stat(join(dir, name)).catch(() => null)
      if (!st?.isFile()) continue
      out.push({ name, size: st.size, mtime: st.mtimeMs, absPath: join(dir, name) })
    }
    return out.sort((a, b) => b.mtime - a.mtime)
  }

  async deleteGalleryImage(project: string, name: string): Promise<void> {
    if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
      throw new Error(`Invalid image name: ${name}`)
    }
    await fs.unlink(join(this.galleryDir(project), name)).catch(() => {})
  }

  async listFiles(project: string): Promise<string[]> {
    const entries = await this.listFileEntries(project)
    return entries.filter((e) => !e.isDir).map((e) => e.name)
  }

  /**
   * Resolve a user-supplied path (may contain `sub/folder` segments) against
   * `<project>/files/`. Returns null for absolute paths, empty/dot segments,
   * `..` escapes or paths that collapse back to the files root itself.
   */
  private resolveFilesPath(project: string, subpath: string): string | null {
    const base = this.filesDir(project)
    const rel = subpath.trim()
    if (!rel) return base
    if (isAbsolute(rel)) return null
    const segments = rel.split(/[\\/]+/).filter((s) => s !== '' && s !== '.')
    if (segments.length === 0 || segments.includes('..')) return null
    const full = join(base, ...segments)
    return full.startsWith(base + sep) ? full : null
  }

  /** One level of `<project>/files/<subpath>`: files and folders, dot-entries skipped. */
  async listFileEntries(project: string, subpath = ''): Promise<FileEntry[]> {
    const target = this.resolveFilesPath(project, subpath)
    if (!target) return []
    try {
      const entries = await fs.readdir(target, { withFileTypes: true })
      return entries
        .filter((e) => !e.name.startsWith('.'))
        .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
        .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1))
    } catch {
      return []
    }
  }

  /** Every file under `<project>/files/` as a relative path (capped, for AI listings). */
  async listFilesDeep(project: string): Promise<string[]> {
    const out: string[] = []
    const walk = async (dir: string, prefix: string): Promise<void> => {
      if (out.length >= MAX_LISTED_FILES) return
      let entries: Dirent[] = []
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (out.length >= MAX_LISTED_FILES) return
        if (e.name.startsWith('.')) continue
        if (e.isDirectory()) {
          await walk(join(dir, e.name), prefix ? `${prefix}/${e.name}` : e.name)
        } else if (e.isFile()) {
          out.push(prefix ? `${prefix}/${e.name}` : e.name)
        }
      }
    }
    await walk(this.filesDir(project), '')
    return out.sort((a, b) => a.localeCompare(b))
  }

  async projectFilePath(project: string, fileName: string): Promise<string | null> {
    if (!fileName.trim()) return null
    const full = this.resolveFilesPath(project, fileName)
    if (!full) return null
    return (await this.pathExists(full)) ? full : null
  }

  // ---- Files explorer (`<project>/files/` tree + mutations, backing the explorer panel) ----

  /** One level of `<project>/files/<subpath>` enriched with size/mtime for the explorer list. */
  async listExplorerEntries(project: string, subpath = ''): Promise<ExplorerEntry[]> {
    const target = this.resolveFilesPath(project, subpath)
    if (!target) return []
    const rel = subpath
      .split(/[\\/]+/)
      .filter((s) => s !== '' && s !== '.')
      .join('/')
    let entries: Dirent[]
    try {
      entries = await fs.readdir(target, { withFileTypes: true })
    } catch {
      return []
    }
    const out: ExplorerEntry[] = []
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      let st
      try {
        st = await fs.stat(join(target, e.name))
      } catch {
        continue
      }
      out.push({
        name: e.name,
        path: rel ? `${rel}/${e.name}` : e.name,
        isDir: e.isDirectory(),
        size: e.isDirectory() ? null : st.size,
        mtime: st.mtimeMs
      })
    }
    return out.sort((a, b) =>
      a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1
    )
  }

  /** Full folder tree of `<project>/files/` (folders only, capped) for the explorer side panel. */
  async listExplorerTree(project: string): Promise<ExplorerFolderNode> {
    const root: ExplorerFolderNode = { name: 'files', path: '', children: [] }
    let count = 1
    const walk = async (
      dir: string,
      rel: string,
      parent: ExplorerFolderNode,
      depth: number
    ): Promise<void> => {
      if (depth > MAX_EXPLORER_TREE_DEPTH || count >= MAX_EXPLORER_TREE_NODES) return
      let entries: Dirent[] = []
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || count >= MAX_EXPLORER_TREE_NODES) continue
        count++
        const childRel = rel ? `${rel}/${e.name}` : e.name
        const child: ExplorerFolderNode = { name: e.name, path: childRel, children: [] }
        parent.children.push(child)
        await walk(join(dir, e.name), childRel, child, depth + 1)
      }
      parent.children.sort((a, b) => a.name.localeCompare(b.name))
    }
    await walk(this.filesDir(project), '', root, 0)
    return root
  }

  /** Validate a single entry name (create folder / rename): no separators, dots-only tricks. */
  private validateEntryName(name: string): string {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Name cannot be empty')
    if (trimmed === '.' || trimmed === '..') throw new Error(`Invalid name: "${trimmed}"`)
    if (trimmed.includes('/') || trimmed.includes('\\')) {
      throw new Error(`Name cannot contain path separators: "${trimmed}"`)
    }
    if (trimmed.startsWith('.')) throw new Error('Name cannot start with a dot')
    if (trimmed.length > 255) throw new Error('Name is too long')
    return trimmed
  }

  /** First available name in `dir`: `name`, then `name (2)`, `name (3)`, … */
  private async uniqueEntryName(dir: string, name: string): Promise<string> {
    if (!(await this.pathExists(join(dir, name)))) return name
    const ext = extname(name)
    const stem = ext ? name.slice(0, -ext.length) : name
    for (let i = 2; ; i++) {
      const candidate = `${stem} (${i})${ext}`
      if (!(await this.pathExists(join(dir, candidate)))) return candidate
    }
  }

  private async copyEntryRecursive(src: string, dest: string): Promise<void> {
    const st = await fs.lstat(src)
    if (st.isDirectory()) {
      await fs.mkdir(dest, { recursive: true })
      for (const entry of await fs.readdir(src, { withFileTypes: true })) {
        await this.copyEntryRecursive(join(src, entry.name), join(dest, entry.name))
      }
    } else {
      await fs.copyFile(src, dest)
    }
  }

  async createFilesFolder(project: string, parentSubpath: string, name: string): Promise<string> {
    const parent = this.resolveFilesPath(project, parentSubpath)
    if (!parent) throw new Error(`Invalid folder path: "${parentSubpath}"`)
    const clean = this.validateEntryName(name)
    await fs.mkdir(parent, { recursive: true })
    const finalName = await this.uniqueEntryName(parent, clean)
    const dest = join(parent, finalName)
    await fs.mkdir(dest)
    return relative(this.filesDir(project), dest)
  }

  /** Resolve explorer item paths, rejecting the files root and escapes. */
  private resolveExplorerItem(project: string, itemPath: string): string {
    const full = this.resolveFilesPath(project, itemPath)
    if (!full || full === this.filesDir(project)) {
      throw new Error(`Invalid path: "${itemPath}"`)
    }
    return full
  }

  async copyFilesEntries(
    project: string,
    fromPaths: string[],
    destSubpath: string
  ): Promise<number> {
    const dest = this.resolveFilesPath(project, destSubpath)
    if (!dest) throw new Error(`Invalid destination folder: "${destSubpath}"`)
    await fs.mkdir(dest, { recursive: true })
    for (const from of fromPaths) {
      const src = this.resolveExplorerItem(project, from)
      if (dest === src || dest.startsWith(src + sep)) {
        throw new Error(`Cannot copy "${basename(src)}" into itself`)
      }
      const finalName = await this.uniqueEntryName(dest, basename(src))
      await this.copyEntryRecursive(src, join(dest, finalName))
    }
    return fromPaths.length
  }

  async moveFilesEntries(
    project: string,
    fromPaths: string[],
    destSubpath: string
  ): Promise<number> {
    const dest = this.resolveFilesPath(project, destSubpath)
    if (!dest) throw new Error(`Invalid destination folder: "${destSubpath}"`)
    await fs.mkdir(dest, { recursive: true })
    for (const from of fromPaths) {
      const src = this.resolveExplorerItem(project, from)
      if (dirname(src) === dest) continue
      if (dest === src || dest.startsWith(src + sep)) {
        throw new Error(`Cannot move "${basename(src)}" into itself`)
      }
      const finalName = await this.uniqueEntryName(dest, basename(src))
      const target = join(dest, finalName)
      try {
        await fs.rename(src, target)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
        await this.copyEntryRecursive(src, target)
        await fs.rm(src, { recursive: true })
      }
    }
    return fromPaths.length
  }

  async renameFilesEntry(project: string, itemPath: string, newName: string): Promise<string> {
    const src = this.resolveExplorerItem(project, itemPath)
    const clean = this.validateEntryName(newName)
    const dest = join(dirname(src), clean)
    if (dest !== src && (await this.pathExists(dest))) {
      throw new Error(`"${clean}" already exists`)
    }
    if (dest !== src) await fs.rename(src, dest)
    return relative(this.filesDir(project), dest)
  }

  async deleteFilesEntries(project: string, itemPaths: string[]): Promise<number> {
    for (const itemPath of itemPaths) {
      const full = this.resolveExplorerItem(project, itemPath)
      await fs.rm(full, { recursive: true, force: true })
    }
    return itemPaths.length
  }

  /** Import an externally dropped file/folder into `<project>/files/<destSubpath>` (raw copy, any type). */
  async importDroppedFile(
    project: string,
    sourcePath: string,
    destSubpath: string,
    fileName?: string
  ): Promise<string> {
    const dest = this.resolveFilesPath(project, destSubpath)
    if (!dest) throw new Error(`Invalid destination folder: "${destSubpath}"`)
    const raw = (fileName || basename(sourcePath)).trim()
    if (!raw || raw === '.' || raw === '..' || raw.includes('/') || raw.includes('\\')) {
      throw new Error(`Invalid file name: "${raw}"`)
    }
    const st = await fs.stat(sourcePath)
    await fs.mkdir(dest, { recursive: true })
    const finalName = await this.uniqueEntryName(dest, raw)
    const target = join(dest, finalName)
    if (st.isDirectory()) {
      await this.copyEntryRecursive(sourcePath, target)
    } else {
      await fs.copyFile(sourcePath, target)
    }
    return relative(this.filesDir(project), target)
  }

  /** Import a dropped file from memory into `<project>/files/<destSubpath>` (raw copy, any type). */
  async importDroppedData(
    project: string,
    data: Uint8Array,
    destSubpath: string,
    fileName: string
  ): Promise<string> {
    const dest = this.resolveFilesPath(project, destSubpath)
    if (!dest) throw new Error(`Invalid destination folder: "${destSubpath}"`)
    const raw = fileName.trim()
    if (!raw || raw === '.' || raw === '..' || raw.includes('/') || raw.includes('\\')) {
      throw new Error(`Invalid file name: "${raw}"`)
    }
    await fs.mkdir(dest, { recursive: true })
    const finalName = await this.uniqueEntryName(dest, raw)
    const target = join(dest, finalName)
    await fs.writeFile(target, data)
    return relative(this.filesDir(project), target)
  }

  /** Read a text file from `<project>/files/` for the explorer preview (capped size). */
  async readFileText(project: string, subpath: string): Promise<string> {
    const full = await this.projectFilePath(project, subpath)
    if (!full) throw new Error(`File not found: "${subpath}"`)
    const st = await fs.stat(full)
    if (st.size > MAX_PREVIEW_TEXT_BYTES) {
      throw new Error(
        `File is too large to preview (${formatBytes(st.size)}). Limit is ${formatBytes(MAX_PREVIEW_TEXT_BYTES)}.`
      )
    }
    return fs.readFile(full, 'utf8')
  }

  // ---- PDF page management + merge (`<project>/files/` PDFs) ----

  /** Resolve a project file for PDF editing: traversal guards + content check + size cap. */
  private async resolvePdfForEdit(
    project: string,
    subpath: string,
    maxBytes: number
  ): Promise<{
    full: string
    name: string
    st: { size: number; mtimeMs: number }
    buffer: Buffer
  }> {
    const full = await this.projectFilePath(project, subpath)
    if (!full) throw new Error(`File not found: "${subpath}"`)
    const st = await fs.stat(full)
    if (st.size > maxBytes) {
      throw new Error(
        `"${basename(full)}" is too large (${formatBytes(st.size)}). Limit is ${formatBytes(maxBytes)}.`
      )
    }
    if ((await detectFileKind(full)) !== 'pdf') {
      throw new Error(`"${basename(full)}" is not a PDF file.`)
    }
    const buffer = await fs.readFile(full)
    return { full, name: basename(full), st, buffer }
  }

  private pdfRenderKey(full: string, st: { size: number; mtimeMs: number }): string {
    return `${full}|${st.size}|${Math.round(st.mtimeMs)}`
  }

  private async guardManagePages(session: PdfInfo, name: string, key: string): Promise<void> {
    if (session.pages > MAX_MANAGE_PDF_PAGES) {
      await closePdfRender(key)
      throw new Error(
        `"${name}" has too many pages to manage (${session.pages}). Limit is ${MAX_MANAGE_PDF_PAGES}.`
      )
    }
  }

  /** Page count + base rotations for the PDF page manager. */
  async pdfInfo(project: string, subpath: string): Promise<PdfInfo> {
    const { full, name, st, buffer } = await this.resolvePdfForEdit(
      project,
      subpath,
      MAX_MANAGE_PDF_BYTES
    )
    const key = this.pdfRenderKey(full, st)
    const session = await openPdfRender(key, buffer)
    await this.guardManagePages(session, name, key)
    return { pages: session.pages, rotations: session.rotations }
  }

  /** Render one page thumbnail for the PDF page manager (optionally rotated). */
  async pdfRenderPage(
    project: string,
    subpath: string,
    page: number,
    rotation?: number
  ): Promise<PdfPageThumbnail> {
    if (!Number.isInteger(page) || page < 1) throw new Error(`Invalid page number: ${page}.`)
    if (rotation !== undefined && ![0, 90, 180, 270].includes(rotation)) {
      throw new Error(`Invalid rotation ${rotation}: must be 0, 90, 180 or 270.`)
    }
    const { full, name, st, buffer } = await this.resolvePdfForEdit(
      project,
      subpath,
      MAX_MANAGE_PDF_BYTES
    )
    const key = this.pdfRenderKey(full, st)
    const session = await openPdfRender(key, buffer)
    await this.guardManagePages(session, name, key)
    return renderPdfPage(key, buffer, page, rotation)
  }

  /** Rebuild a PDF (reorder/delete/rotate) and save it beside the source as `name (pages).pdf`. */
  async pdfRebuild(project: string, subpath: string, edits: PdfPageEdit[]): Promise<string> {
    const { full, name, buffer } = await this.resolvePdfForEdit(
      project,
      subpath,
      MAX_MANAGE_PDF_BYTES
    )
    const pageCount = await pdfPageCount(buffer, name)
    if (pageCount > MAX_MANAGE_PDF_PAGES) {
      throw new Error(
        `"${name}" has too many pages to manage (${pageCount}). Limit is ${MAX_MANAGE_PDF_PAGES}.`
      )
    }
    const out = await rebuildPdfPages(buffer, edits, name)
    const dir = dirname(full)
    const ext = extname(name)
    const stem = ext ? name.slice(0, -ext.length) : name
    const finalName = await this.uniqueEntryName(dir, `${stem} (pages).pdf`)
    const dest = join(dir, finalName)
    await fs.writeFile(dest, out)
    return relative(this.filesDir(project), dest)
  }

  /** Merge selected PDFs (in array order) into a new PDF written into `destSubpath`. */
  async pdfMerge(
    project: string,
    sourceSubpaths: string[],
    destSubpath: string,
    destName?: string
  ): Promise<string> {
    if (!Array.isArray(sourceSubpaths) || sourceSubpaths.length < 2) {
      throw new Error('Select at least two PDFs to merge.')
    }
    if (sourceSubpaths.length > MAX_MERGE_FILES) {
      throw new Error(
        `Too many PDFs selected (${sourceSubpaths.length}). Limit is ${MAX_MERGE_FILES}.`
      )
    }
    const names: string[] = []
    const buffers: Buffer[] = []
    let totalBytes = 0
    for (const sourceSubpath of sourceSubpaths) {
      const { name, buffer } = await this.resolvePdfForEdit(
        project,
        sourceSubpath,
        MAX_MANAGE_PDF_BYTES
      )
      totalBytes += buffer.length
      if (totalBytes > MAX_MERGE_TOTAL_BYTES) {
        throw new Error(
          `Selected PDFs are too large in total (${formatBytes(totalBytes)}). Limit is ${formatBytes(MAX_MERGE_TOTAL_BYTES)}.`
        )
      }
      names.push(name)
      buffers.push(buffer)
    }
    let totalPages = 0
    for (let i = 0; i < buffers.length; i++) {
      totalPages += await pdfPageCount(buffers[i], names[i])
    }
    if (totalPages > MAX_MERGE_TOTAL_PAGES) {
      throw new Error(
        `Selected PDFs have too many pages in total (${totalPages}). Limit is ${MAX_MERGE_TOTAL_PAGES}.`
      )
    }
    const merged = await mergePdfs(buffers, names)
    const dest = this.resolveFilesPath(project, destSubpath)
    if (!dest) throw new Error(`Invalid destination folder: "${destSubpath}"`)
    const clean = this.validateEntryName(destName || 'merged.pdf')
    const finalName = await this.uniqueEntryName(
      dest,
      extname(clean).toLowerCase() === '.pdf' ? clean : `${clean}.pdf`
    )
    const destPath = join(dest, finalName)
    await fs.writeFile(destPath, merged)
    return relative(this.filesDir(project), destPath)
  }

  // ---- Module run storage (JSON kept in <project>/.data/modules/, out of the # file picker) ----

  private moduleTempPath(project: string, runId: string): string {
    return join(this.modulesDir(project), `${validateNoteId(runId)}.json`)
  }

  private modulePromptPath(project: string, runId: string): string {
    return join(this.modulesDir(project), `${validateNoteId(runId)}.prompt.json`)
  }

  private moduleChatPath(project: string, runId: string): string {
    return join(this.modulesDir(project), `${validateNoteId(runId)}.chat.json`)
  }

  async writeModulePrompt(
    project: string,
    runId: string,
    prompt: { runId: string; module: ModuleInfo; title: string; prompt: string }
  ): Promise<void> {
    const dir = this.modulesDir(project)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      this.modulePromptPath(project, runId),
      JSON.stringify(prompt, null, 2),
      'utf8'
    )
  }

  async writeModuleRun(project: string, runId: string, run: ModuleRun): Promise<void> {
    const dir = this.modulesDir(project)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(this.moduleTempPath(project, runId), JSON.stringify(run, null, 2), 'utf8')
  }

  /** Persist a module run's subagent conversation transcript. */
  async writeModuleChat(
    project: string,
    runId: string,
    messages: ModuleChatMessage[]
  ): Promise<void> {
    const dir = this.modulesDir(project)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      this.moduleChatPath(project, runId),
      JSON.stringify(messages, null, 2),
      'utf8'
    )
  }

  /** Read a persisted module run transcript; returns [] on missing/corrupt file. */
  async readModuleChat(project: string, runId: string): Promise<ModuleChatMessage[]> {
    try {
      const raw = await fs.readFile(this.moduleChatPath(project, runId), 'utf8')
      const messages = JSON.parse(raw)
      if (!Array.isArray(messages)) return []
      return messages.filter(
        (m): m is ModuleChatMessage =>
          !!m && typeof m === 'object' && ['system', 'user', 'assistant', 'tool'].includes(m.role)
      )
    } catch {
      return []
    }
  }

  // ---- Module raw AI trace (<project>/.data/modules/<runId>.trace.jsonl, append-only) ----

  moduleTracePath(project: string, runId: string): string {
    return join(this.modulesDir(project), `${validateNoteId(runId)}.trace.jsonl`)
  }

  legacyModuleTracePath(project: string, runId: string): string {
    return join(this.modulesDir(project), `${validateNoteId(runId)}.trace.json`)
  }

  async appendModuleTrace(
    project: string,
    runId: string,
    header: AiTraceHeader,
    lines: string[]
  ): Promise<void> {
    await fs.mkdir(this.modulesDir(project), { recursive: true })
    await appendTraceFile(
      this.moduleTracePath(project, runId),
      this.legacyModuleTracePath(project, runId),
      header,
      lines
    )
  }

  async readModuleTrace(project: string, runId: string): Promise<AiTraceFile | null> {
    return readTraceFile(
      this.moduleTracePath(project, runId),
      this.legacyModuleTracePath(project, runId)
    )
  }

  async deleteModuleTrace(project: string, runId: string): Promise<void> {
    await fs.unlink(this.moduleTracePath(project, runId)).catch(() => {})
    await fs.unlink(this.legacyModuleTracePath(project, runId)).catch(() => {})
  }

  /** Read all persisted run snapshots for a project (used to list history across restarts). */
  async listStoredModuleRuns(project: string): Promise<ModuleRun[]> {
    const dir = this.modulesDir(project)
    let entries: string[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      return []
    }
    const runs: ModuleRun[] = []
    for (const entry of entries) {
      if (
        !entry.endsWith('.json') ||
        entry.endsWith('.prompt.json') ||
        entry.endsWith('.trace.json')
      )
        continue
      try {
        const run = JSON.parse(await fs.readFile(join(dir, entry), 'utf8')) as ModuleRun
        if (run && typeof run.runId === 'string' && Array.isArray(run.steps)) {
          runs.push(run)
        }
      } catch {
        // skip corrupt run file
      }
    }
    runs.sort((a, b) => b.updatedAt - a.updatedAt)
    return runs
  }

  /**
   * Delete persisted run files whose status is terminal (history). Active
   * runs stay. Optionally also delete each removed run's output file (only if
   * it lives inside the project). Returns the number of runs removed.
   */
  async clearModuleHistoryRuns(
    project: string,
    excludeActive: string[],
    deleteOutputFiles = false
  ): Promise<number> {
    const active = new Set(excludeActive)
    const dir = this.modulesDir(project)
    const outputDir = this.filesDir(project)
    let entries: string[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      return 0
    }
    let removed = 0
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue
      const full = join(dir, entry)
      let run: ModuleRun
      try {
        run = JSON.parse(await fs.readFile(full, 'utf8')) as ModuleRun
      } catch {
        continue
      }
      if (!run || typeof run.runId !== 'string' || active.has(run.runId)) continue
      if (run.runId !== validateNoteId(run.runId)) continue
      if (deleteOutputFiles) {
        const prefix = outputDir + sep
        for (const out of outputFilesOf(run)) {
          if (out.startsWith(prefix)) await fs.rm(out, { force: true })
        }
      }
      await fs.rm(full, { force: true })
      const prompt = join(dir, `${run.runId}.prompt.json`)
      await fs.rm(prompt, { force: true })
      const chat = join(dir, `${run.runId}.chat.json`)
      await fs.rm(chat, { force: true })
      const trace = join(dir, `${run.runId}.trace.jsonl`)
      await fs.rm(trace, { force: true })
      const legacyTrace = join(dir, `${run.runId}.trace.json`)
      await fs.rm(legacyTrace, { force: true })
      removed++
    }
    return removed
  }

  /**
   * Delete a single module run (history) and its prompt file. Optionally also
   * delete its output file (only if it lives inside the project). Returns true
   * if a run file was removed.
   */
  async deleteModuleRun(
    project: string,
    runId: string,
    deleteOutputFiles = false
  ): Promise<boolean> {
    const runPath = this.moduleTempPath(project, runId)
    const existed = await fs
      .access(runPath)
      .then(() => true)
      .catch(() => false)
    let run: ModuleRun | undefined
    if (existed) {
      try {
        run = JSON.parse(await fs.readFile(runPath, 'utf8')) as ModuleRun
      } catch {
        run = undefined
      }
      if (deleteOutputFiles) {
        const outputDir = this.filesDir(project)
        const prefix = outputDir + sep
        for (const out of outputFilesOf(run)) {
          if (out.startsWith(prefix)) await fs.rm(out, { force: true })
        }
      }
    }
    const prompt = this.modulePromptPath(project, runId)
    await fs.rm(prompt, { force: true })
    const chat = this.moduleChatPath(project, runId)
    await fs.rm(chat, { force: true })
    const trace = this.moduleTracePath(project, runId)
    await fs.rm(trace, { force: true })
    const legacyTrace = this.legacyModuleTracePath(project, runId)
    await fs.rm(legacyTrace, { force: true })
    await fs.rm(runPath, { force: true })
    return existed
  }

  /** Pick a non-colliding, safe path in <project>/files/ for a generated output file. */
  async uniqueOutputPath(project: string, fileName: string): Promise<string> {
    const dir = this.filesDir(project)
    await fs.mkdir(dir, { recursive: true })
    const original = basename(fileName).trim()
    if (!original) throw new Error('Output file name is empty')
    const ext = extname(original)
    const stem = ext ? original.slice(0, -ext.length) : original
    const base = slugify(stem)
    let candidate = `${base}${ext}`
    let i = 2
    while (await this.pathExists(join(dir, candidate))) {
      candidate = `${base}-${i++}${ext}`
    }
    return join(dir, candidate)
  }

  // ---- Temporary module output (<project>/.data/modules/temp/) ----

  /** Directory for temporary module/shared tool files, kept out of the # file picker. */
  moduleTempDir(project: string): string {
    return join(this.modulesDir(project), 'temp')
  }

  /** Pick a non-colliding, safe temp path inside <project>/.data/modules/temp/. */
  async uniqueModuleTempPath(project: string, fileName: string): Promise<string> {
    const dir = this.moduleTempDir(project)
    await fs.mkdir(dir, { recursive: true })
    const original = basename(fileName).trim()
    if (!original) throw new Error('Temp file name is empty')
    const ext = extname(original)
    const stem = ext ? original.slice(0, -ext.length) : original
    const base = slugify(stem) || 'temp'
    let candidate = `${base}${ext}`
    let i = 2
    while (await this.pathExists(join(dir, candidate))) {
      candidate = `${base}-${i++}${ext}`
    }
    return join(dir, candidate)
  }

  /**
   * Delete temp module files (PNG + its sibling .json/.svg) after a presentation
   * has embedded them. Only removes files inside <project>/.data/modules/temp/.
   */
  async cleanupModuleTempFiles(project: string, pngPaths: string[]): Promise<number> {
    const prefix = this.moduleTempDir(project) + sep
    let removed = 0
    const seen = new Set<string>()
    for (const p of pngPaths) {
      if (typeof p !== 'string' || !p.startsWith(prefix)) continue
      const siblings = [p, p.replace(/\.png$/i, '.json'), p.replace(/\.png$/i, '.svg')]
      for (const f of siblings) {
        if (seen.has(f)) continue
        seen.add(f)
        try {
          await fs.unlink(f)
          removed++
        } catch {
          // ignore missing/already-removed files
        }
      }
    }
    return removed
  }

  private async uniqueNoteId(project: string, base: string, exclude?: string): Promise<string> {
    const entries = await this.scanNoteEntries(project)
    const taken = new Set(entries.map((e) => e.id))
    let candidate = base
    let i = 2
    while (true) {
      if (candidate === exclude) return candidate
      if (!taken.has(candidate)) return candidate
      candidate = `${base}-${i++}`
    }
  }

  private async scheduleIdExists(project: string, id: string): Promise<boolean> {
    return this.pathExists(this.schedulePath(project, id))
  }

  // ---- Planner (project schedules) ----

  async listSchedules(project: string): Promise<ScheduleMeta[]> {
    const dir = this.plannerDir(project)
    let entries: string[]
    try {
      entries = await fs.readdir(dir)
    } catch {
      return []
    }
    const schedules: ScheduleMeta[] = []
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry === 'calendar.json') continue
      const id = entry.slice(0, -5)
      let meta: { name: string; updatedAt: number; taskCount: number } | null = null
      try {
        const schedule = JSON.parse(await fs.readFile(join(dir, entry), 'utf8')) as Schedule
        if (!schedule || typeof schedule.id !== 'string') throw new Error('Invalid schedule')
        meta = {
          name: schedule.name?.trim() || id,
          updatedAt: schedule.updatedAt ?? 0,
          taskCount: Array.isArray(schedule.tasks)
            ? schedule.tasks.reduce((n, t) => n + countTasks(t), 0)
            : 0
        }
      } catch {
        // ignore corrupt file
      }
      schedules.push({
        id,
        name: meta?.name ?? id,
        updatedAt: meta?.updatedAt ?? 0,
        taskCount: meta?.taskCount ?? 0
      })
    }
    schedules.sort((a, b) => a.name.localeCompare(b.name))
    return schedules
  }

  async readSchedule(project: string, id: string): Promise<Schedule | null> {
    try {
      const schedule = JSON.parse(
        await fs.readFile(this.schedulePath(project, id), 'utf8')
      ) as Schedule
      if (!schedule || typeof schedule.id !== 'string' || !Array.isArray(schedule.tasks)) {
        throw new Error('Invalid schedule')
      }
      return schedule
    } catch {
      return null
    }
  }

  /**
   * Serialize per-project planner operations: chat tools and the UI editor both
   * mutate the same schedule files. Non-reentrant — wrapped bodies must use the
   * raw writeSchedule, never the public saveSchedule.
   */
  private withPlannerLock<T>(project: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.plannerLocks.get(project) ?? Promise.resolve()
    const run = prev.then(fn)
    this.plannerLocks.set(
      project,
      run.then(
        () => undefined,
        () => undefined
      )
    )
    return run
  }

  async saveSchedule(project: string, schedule: Schedule): Promise<void> {
    return this.withPlannerLock(project, () => this.writeSchedule(project, schedule))
  }

  private async writeSchedule(project: string, schedule: Schedule): Promise<void> {
    if (!schedule || typeof schedule.id !== 'string') throw new Error('Invalid schedule')
    await fs.mkdir(this.plannerDir(project), { recursive: true })
    await this.atomicWriteJson(this.schedulePath(project, schedule.id), schedule)
    try {
      await captureScheduleSnapshot(
        this.scheduleSnapshotDir(project, schedule.id),
        schedule,
        Date.now()
      )
    } catch {
      // snapshot failure must never fail the save
    }
  }

  async createSchedule(project: string, name: string): Promise<ScheduleMeta> {
    return this.withPlannerLock(project, async () => {
      const base = slugify(name) || 'untitled'
      if (await this.scheduleIdExists(project, base)) {
        throw new Error(`A schedule with the name "${name.trim()}" already exists`)
      }
      const id = base
      const now = Date.now()
      const display = name.trim() || base
      const schedule: Schedule = { id, name: display, createdAt: now, updatedAt: now, tasks: [] }
      await this.writeSchedule(project, schedule)
      return { id, name: display, updatedAt: now, taskCount: 0 }
    })
  }

  /**
   * Mutate a schedule atomically: fn receives the current schedule and returns
   * the one to persist plus the value to surface to the caller.
   */
  async withSchedule<R>(
    project: string,
    scheduleId: string,
    fn: (schedule: Schedule) => { save: Schedule; value: R } | Promise<{ save: Schedule; value: R }>
  ): Promise<R> {
    return this.withPlannerLock(project, async () => {
      const schedule = await this.readSchedule(project, scheduleId)
      if (!schedule) throw new Error(`Schedule "${scheduleId}" not found`)
      const { save, value } = await fn(schedule)
      await this.writeSchedule(project, save)
      return value
    })
  }

  /** Re-roll every schedule's rollups with the given calendar in one locked pass. */
  async rerollSchedules(project: string, calendar: ProjectCalendar): Promise<number> {
    return this.withPlannerLock(project, async () => {
      const metas = await this.listSchedules(project)
      let reRolled = 0
      for (const meta of metas) {
        const schedule = await this.readSchedule(project, meta.id)
        if (!schedule) continue
        await this.writeSchedule(project, {
          ...schedule,
          tasks: rollupScheduleTasks(
            applyDependencies(stripInvalidLinks(schedule.tasks).tasks, calendar).tasks,
            calendar,
            schedule.percentBasis
          ),
          updatedAt: Date.now()
        })
        reRolled++
      }
      return reRolled
    })
  }

  async renameSchedule(project: string, id: string, newName: string): Promise<ScheduleMeta> {
    return this.withPlannerLock(project, async () => {
      const schedule = await this.readSchedule(project, id)
      if (!schedule) throw new Error(`Schedule "${id}" not found`)
      const trimmed = newName.trim()
      if (trimmed) schedule.name = trimmed
      const newId = slugify(schedule.name)
      if (newId !== id && (await this.scheduleIdExists(project, newId))) {
        throw new Error(
          `A schedule with the name "${schedule.name}" already exists (file ${newId}.json)`
        )
      }
      schedule.id = newId
      schedule.updatedAt = Date.now()
      if (newId === id) {
        await this.writeSchedule(project, schedule)
      } else {
        await fs.mkdir(this.plannerDir(project), { recursive: true })
        await this.atomicWriteJson(this.schedulePath(project, newId), schedule)
        await moveSnapshotDir(
          this.scheduleSnapshotDir(project, id),
          this.scheduleSnapshotDir(project, newId)
        )
        await fs.unlink(this.schedulePath(project, id)).catch(() => {})
      }
      return {
        id: newId,
        name: schedule.name,
        updatedAt: schedule.updatedAt,
        taskCount: schedule.tasks.reduce((n, t) => n + countTasks(t), 0)
      }
    })
  }

  async duplicateSchedule(project: string, id: string): Promise<ScheduleMeta> {
    return this.withPlannerLock(project, async () => {
      const schedule = await this.readSchedule(project, id)
      if (!schedule) throw new Error(`Schedule "${id}" not found`)
      const base = `${schedule.name} (copy)`
      let name = base
      let newId = slugify(name) || 'copy'
      for (let i = 2; await this.scheduleIdExists(project, newId); i++) {
        name = `${base} ${i}`
        newId = slugify(name) || `copy-${i}`
      }
      const now = Date.now()
      const copy: Schedule = { ...schedule, id: newId, name, createdAt: now, updatedAt: now }
      await this.writeSchedule(project, copy)
      return {
        id: newId,
        name,
        updatedAt: now,
        taskCount: copy.tasks.reduce((n, t) => n + countTasks(t), 0)
      }
    })
  }

  async deleteSchedule(project: string, id: string): Promise<void> {
    return this.withPlannerLock(project, async () => {
      await fs.unlink(this.schedulePath(project, id)).catch(() => {})
      await deleteSnapshotDir(this.scheduleSnapshotDir(project, id))
    })
  }

  /** Snapshot history of one schedule (newest first). */
  async listSnapshots(project: string, scheduleId: string): Promise<SnapshotMeta[]> {
    return listSnapshotMetas(this.scheduleSnapshotDir(project, scheduleId))
  }

  async readSnapshot(project: string, scheduleId: string, ts: number): Promise<Schedule | null> {
    return readSnapshotFile(this.scheduleSnapshotDir(project, scheduleId), ts)
  }

  /**
   * Restore a snapshot: writes the snapshot back through the locked save path,
   * then captures the overwritten content forced + nudged one minute back —
   * capturing in this order keeps both sides of the restore in separate
   * retention buckets, so a restore is always reversible.
   */
  async restoreSnapshot(project: string, scheduleId: string, ts: number): Promise<Schedule> {
    return this.withPlannerLock(project, async () => {
      const current = await this.readSchedule(project, scheduleId)
      if (!current) throw new Error(`Schedule "${scheduleId}" not found`)
      const snapshot = await readSnapshotFile(this.scheduleSnapshotDir(project, scheduleId), ts)
      if (!snapshot) throw new Error(`Snapshot not found`)
      const restored: Schedule = { ...snapshot, id: scheduleId, updatedAt: Date.now() }
      await this.writeSchedule(project, restored)
      try {
        await captureScheduleSnapshot(
          this.scheduleSnapshotDir(project, scheduleId),
          current,
          Date.now() - 60_000,
          { force: true }
        )
      } catch {
        // best effort — restoring matters more than the pre-restore snapshot
      }
      return restored
    })
  }

  async setSnapshotTag(
    project: string,
    scheduleId: string,
    ts: number,
    tag: string | null
  ): Promise<void> {
    return this.withPlannerLock(project, () =>
      setSnapshotTag(this.scheduleSnapshotDir(project, scheduleId), ts, tag)
    )
  }

  async deleteSnapshot(project: string, scheduleId: string, ts: number): Promise<void> {
    return this.withPlannerLock(project, () =>
      deleteSnapshotFile(this.scheduleSnapshotDir(project, scheduleId), ts)
    )
  }

  // ---- Calendar (shared project working-day config) ----

  async readCalendar(project: string): Promise<ProjectCalendar> {
    try {
      const calendar = JSON.parse(
        await fs.readFile(this.calendarPath(project), 'utf8')
      ) as ProjectCalendar
      return normalizeCalendar(calendar)
    } catch {
      return defaultCalendar()
    }
  }

  async saveCalendar(project: string, calendar: ProjectCalendar): Promise<void> {
    return this.withPlannerLock(project, async () => {
      await fs.mkdir(this.plannerDir(project), { recursive: true })
      await this.atomicWriteJson(this.calendarPath(project), normalizeCalendar(calendar))
    })
  }

  // ---- Kanban ----

  /**
   * Serialize per-project kanban operations: chat tools, module runs and the UI
   * all mutate the same board files. Non-reentrant — wrapped bodies must use the
   * raw readKanban/writeKanban/writeKanbanArchive, never the public methods.
   */
  private withKanbanLock<T>(project: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.kanbanLocks.get(project) ?? Promise.resolve()
    const run = prev.then(fn)
    this.kanbanLocks.set(
      project,
      run.then(
        () => undefined,
        () => undefined
      )
    )
    return run
  }

  async loadKanban(project: string): Promise<KanbanBoard> {
    return this.withKanbanLock(project, () => this.readKanban(project))
  }

  private async readKanban(project: string): Promise<KanbanBoard> {
    const path = this.kanbanPath(project)
    if (await this.pathExists(path)) {
      try {
        const raw = await fs.readFile(path, 'utf8')
        return normalizeBoard(JSON.parse(raw))
      } catch {
        return normalizeBoard(undefined)
      }
    }
    const legacyTodoPath = join(this.projectDir(project), 'TODO.md')
    if (await this.pathExists(legacyTodoPath)) {
      const board = await this.migrateTodoFile(legacyTodoPath)
      await this.writeKanban(project, board)
      await fs.unlink(legacyTodoPath).catch(() => {})
      return board
    }
    return defaultBoard()
  }

  async saveKanban(project: string, board: KanbanBoard): Promise<KanbanBoard> {
    return this.withKanbanLock(project, () => this.writeKanban(project, board))
  }

  private async writeKanban(project: string, board: KanbanBoard): Promise<KanbanBoard> {
    const normalized = normalizeBoard(board)
    await fs.mkdir(this.kanbanDir(project), { recursive: true })
    await this.atomicWriteJson(this.kanbanPath(project), normalized)
    return normalized
  }

  async createKanbanCard(project: string, input: NewKanbanCardInput): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const title = (input.title ?? '').trim()
      if (!title) throw new Error('Card title is required')
      const column = input.column?.trim() ? findColumnByName(board, input.column) : undefined
      const columnId = column?.id ?? board.columns[0].id
      if (!board.columns.some((c) => c.id === columnId)) {
        throw new Error(`Column "${input.column}" not found`)
      }
      const now = Date.now()
      const card: KanbanCard = {
        id: newCardId(),
        title,
        description: (input.description ?? '').trim(),
        comments: normalizeComments(input.comments ?? []),
        columnId,
        priority: input.priority ?? null,
        labels: (input.labels ?? []).map((l) => l.trim()).filter(Boolean),
        dueDate: input.dueDate ?? null,
        storyPoints: input.storyPoints ?? null,
        assignee: (input.assignee ?? '').trim(),
        attributes: input.attributes ?? {},
        secretAttributes: (input.secretAttributes ?? []).filter(
          (k) => k in (input.attributes ?? {})
        ),
        createdAt: now,
        updatedAt: now
      }
      board.cards.push(card)
      return this.writeKanban(project, board)
    })
  }

  async updateKanbanCard(
    project: string,
    cardId: string,
    patch: KanbanCardPatch
  ): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const card = board.cards.find((c) => c.id === cardId)
      if (!card) throw new Error(`Card "${cardId}" not found`)
      if (patch.title !== undefined) {
        const title = patch.title.trim()
        if (!title) throw new Error('Card title cannot be empty')
        card.title = title
      }
      if (patch.description !== undefined) card.description = patch.description.trim()
      if (patch.columnId !== undefined) {
        if (!board.columns.some((c) => c.id === patch.columnId)) {
          throw new Error(`Column "${patch.columnId}" not found`)
        }
        card.columnId = patch.columnId
      }
      if (patch.priority !== undefined) card.priority = patch.priority
      if (patch.labels !== undefined) {
        card.labels = patch.labels.map((l) => l.trim()).filter(Boolean)
      }
      if (patch.dueDate !== undefined) card.dueDate = patch.dueDate
      if (patch.storyPoints !== undefined) card.storyPoints = patch.storyPoints
      if (patch.assignee !== undefined) card.assignee = patch.assignee.trim()
      if (patch.attributes !== undefined) card.attributes = patch.attributes
      if (patch.secretAttributes !== undefined) {
        card.secretAttributes = patch.secretAttributes.filter((k) => k in card.attributes)
      }
      if (patch.comments !== undefined) card.comments = normalizeComments(patch.comments)
      card.updatedAt = Date.now()
      return this.writeKanban(project, board)
    })
  }

  async moveKanbanCard(
    project: string,
    cardId: string,
    columnId: string,
    index?: number
  ): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const card = board.cards.find((c) => c.id === cardId)
      if (!card) throw new Error(`Card "${cardId}" not found`)
      if (!board.columns.some((c) => c.id === columnId)) {
        throw new Error(`Column "${columnId}" not found`)
      }
      board.cards = board.cards.filter((c) => c.id !== cardId)
      card.columnId = columnId
      card.updatedAt = Date.now()
      const inColumn = board.cards.filter((c) => c.columnId === columnId)
      const at =
        index === undefined ? inColumn.length : Math.max(0, Math.min(index, inColumn.length))
      if (at >= inColumn.length) {
        board.cards.push(card)
      } else {
        const anchor = inColumn[at]
        const globalIndex = board.cards.findIndex((c) => c.id === anchor.id)
        board.cards.splice(globalIndex, 0, card)
      }
      return this.writeKanban(project, board)
    })
  }

  async deleteKanbanCard(project: string, cardId: string): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const next = board.cards.filter((c) => c.id !== cardId)
      if (next.length === board.cards.length) throw new Error(`Card "${cardId}" not found`)
      board.cards = next
      return this.writeKanban(project, board)
    })
  }

  private async withKanbanCard(
    project: string,
    cardId: string,
    fn: (card: KanbanCard) => void
  ): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const card = board.cards.find((c) => c.id === cardId)
      if (!card) throw new Error(`Card "${cardId}" not found`)
      fn(card)
      return this.writeKanban(project, board)
    })
  }

  async addKanbanComment(
    project: string,
    cardId: string,
    input: KanbanCommentInput
  ): Promise<KanbanBoard> {
    return this.withKanbanCard(project, cardId, (card) => {
      const comment = (input.comment ?? '').trim()
      if (!comment) throw new Error('Comment text is required')
      card.comments.push({
        id: newCommentId(),
        comment,
        commentBy: input.commentBy?.trim() ? input.commentBy.trim() : 'you',
        timestamp: Date.now()
      })
      card.updatedAt = Date.now()
    })
  }

  async updateKanbanComment(
    project: string,
    cardId: string,
    commentId: string,
    input: KanbanCommentInput
  ): Promise<KanbanBoard> {
    return this.withKanbanCard(project, cardId, (card) => {
      const comment = (input.comment ?? '').trim()
      if (!comment) throw new Error('Comment text is required')
      const target = card.comments.find((c) => c.id === commentId)
      if (!target) throw new Error(`Comment "${commentId}" not found`)
      target.comment = comment
      if (input.commentBy !== undefined && input.commentBy.trim()) {
        target.commentBy = input.commentBy.trim()
      }
      card.updatedAt = Date.now()
    })
  }

  async deleteKanbanComment(
    project: string,
    cardId: string,
    commentId: string
  ): Promise<KanbanBoard> {
    return this.withKanbanCard(project, cardId, (card) => {
      const next = card.comments.filter((c) => c.id !== commentId)
      if (next.length === card.comments.length) throw new Error(`Comment "${commentId}" not found`)
      card.comments = next
      card.updatedAt = Date.now()
    })
  }

  async addKanbanColumn(project: string, input: NewKanbanColumnInput): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const title = (input.title ?? '').trim()
      if (!title) throw new Error('Column title is required')
      const id = slugify(title)
      if (board.columns.some((c) => c.id === id)) {
        throw new Error(`Column "${title}" already exists`)
      }
      board.columns.push({
        id,
        title,
        color: input.color ?? null,
        highlightOverdue: input.highlightOverdue ?? true
      })
      return this.writeKanban(project, board)
    })
  }

  async updateKanbanColumn(
    project: string,
    columnId: string,
    patch: KanbanColumnPatch
  ): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const column = board.columns.find((c) => c.id === columnId)
      if (!column) throw new Error(`Column "${columnId}" not found`)
      const title = patch.title !== undefined ? patch.title.trim() : column.title
      if (!title) throw new Error('Column title cannot be empty')
      const id = slugify(title)
      if (id !== columnId && board.columns.some((c) => c.id === id)) {
        throw new Error(`Column "${title}" already exists`)
      }
      if (id !== columnId) {
        for (const card of board.cards) {
          if (card.columnId === columnId) card.columnId = id
        }
      }
      column.id = id
      column.title = title
      if (patch.color !== undefined) column.color = patch.color
      if (patch.highlightOverdue !== undefined) column.highlightOverdue = patch.highlightOverdue
      return this.writeKanban(project, board)
    })
  }

  async moveKanbanColumn(project: string, columnId: string, toIndex: number): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const from = board.columns.findIndex((c) => c.id === columnId)
      if (from === -1) throw new Error(`Column "${columnId}" not found`)
      const [column] = board.columns.splice(from, 1)
      const at = Math.max(0, Math.min(toIndex, board.columns.length))
      board.columns.splice(at, 0, column)
      return this.writeKanban(project, board)
    })
  }

  async deleteKanbanColumn(
    project: string,
    columnId: string,
    options: { mode: 'move' | 'delete'; targetColumnId?: string }
  ): Promise<KanbanBoard> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const column = board.columns.find((c) => c.id === columnId)
      if (!column) throw new Error(`Column "${columnId}" not found`)
      if (board.columns.length <= 1) throw new Error('A board needs at least one column')
      const affected = board.cards.filter((c) => c.columnId === columnId)
      if (options.mode === 'move') {
        const target = board.columns.find((c) => c.id === options.targetColumnId)
        if (!target || target.id === columnId) {
          throw new Error(`Target column "${options.targetColumnId}" not found`)
        }
        for (const card of affected) {
          card.columnId = target.id
          card.updatedAt = Date.now()
        }
      } else {
        board.cards = board.cards.filter((c) => c.columnId !== columnId)
      }
      board.columns = board.columns.filter((c) => c.id !== columnId)
      return this.writeKanban(project, board)
    })
  }

  async loadKanbanArchive(project: string): Promise<KanbanArchive> {
    const path = this.kanbanArchivePath(project)
    if (!(await this.pathExists(path))) return defaultArchive()
    try {
      const raw = await fs.readFile(path, 'utf8')
      return normalizeArchive(JSON.parse(raw))
    } catch {
      return normalizeArchive(undefined)
    }
  }

  private async writeKanbanArchive(
    project: string,
    archive: KanbanArchive
  ): Promise<KanbanArchive> {
    const normalized = normalizeArchive(archive)
    await fs.mkdir(this.kanbanDir(project), { recursive: true })
    await this.atomicWriteJson(this.kanbanArchivePath(project), normalized)
    return normalized
  }

  async archiveKanbanCard(project: string, cardId: string): Promise<KanbanArchiveMove> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      const card = board.cards.find((c) => c.id === cardId)
      if (!card) throw new Error(`Card "${cardId}" not found`)
      const archive = await this.loadKanbanArchive(project)
      if (archive.cards.some((c) => c.id === cardId)) {
        throw new Error(`Card "${cardId}" is already archived`)
      }
      board.cards = board.cards.filter((c) => c.id !== cardId)
      archive.cards.push(card)
      await this.writeKanban(project, board)
      await this.writeKanbanArchive(project, archive)
      return { board, archive }
    })
  }

  async archiveKanbanColumn(project: string, columnId: string): Promise<KanbanArchiveMove> {
    return this.withKanbanLock(project, async () => {
      const board = await this.readKanban(project)
      if (!board.columns.some((c) => c.id === columnId)) {
        throw new Error(`Column "${columnId}" not found`)
      }
      const archive = await this.loadKanbanArchive(project)
      const moving = board.cards.filter((c) => c.columnId === columnId)
      const archivedIds = new Set(archive.cards.map((c) => c.id))
      const fresh = moving.filter((c) => !archivedIds.has(c.id))
      board.cards = board.cards.filter((c) => c.columnId !== columnId)
      archive.cards.push(...fresh)
      await this.writeKanban(project, board)
      await this.writeKanbanArchive(project, archive)
      return { board, archive }
    })
  }

  async restoreKanbanCard(project: string, cardId: string): Promise<KanbanArchiveMove> {
    return this.restoreKanbanCards(project, [cardId])
  }

  async restoreKanbanCards(project: string, cardIds: string[]): Promise<KanbanArchiveMove> {
    return this.withKanbanLock(project, async () => {
      const ids = new Set(cardIds)
      const archive = await this.loadKanbanArchive(project)
      const cards = archive.cards.filter((c) => ids.has(c.id))
      for (const id of ids) {
        if (!cards.some((c) => c.id === id)) {
          throw new Error(`Archived card "${id}" not found`)
        }
      }
      const board = await this.readKanban(project)
      const boardIds = new Set(board.cards.map((c) => c.id))
      for (const card of cards) {
        if (boardIds.has(card.id)) {
          throw new Error(`Card "${card.id}" already exists on the board`)
        }
      }
      archive.cards = archive.cards.filter((c) => !ids.has(c.id))
      const now = Date.now()
      for (const card of cards) {
        if (!board.columns.some((c) => c.id === card.columnId)) {
          card.columnId = board.columns[0].id
        }
        card.updatedAt = now
        board.cards.push(card)
      }
      await this.writeKanban(project, board)
      await this.writeKanbanArchive(project, archive)
      return { board, archive }
    })
  }

  async deleteArchivedKanbanCard(project: string, cardId: string): Promise<KanbanArchive> {
    return this.deleteArchivedKanbanCards(project, [cardId])
  }

  async deleteArchivedKanbanCards(project: string, cardIds: string[]): Promise<KanbanArchive> {
    return this.withKanbanLock(project, async () => {
      const ids = new Set(cardIds)
      const archive = await this.loadKanbanArchive(project)
      const archivedIds = new Set(archive.cards.map((c) => c.id))
      for (const id of ids) {
        if (!archivedIds.has(id)) throw new Error(`Archived card "${id}" not found`)
      }
      archive.cards = archive.cards.filter((c) => !ids.has(c.id))
      return this.writeKanbanArchive(project, archive)
    })
  }

  async clearKanbanArchive(project: string): Promise<KanbanArchive> {
    return this.withKanbanLock(project, async () => {
      const archive = await this.loadKanbanArchive(project)
      archive.cards = []
      return this.writeKanbanArchive(project, archive)
    })
  }

  private async migrateTodoFile(todoPath: string): Promise<KanbanBoard> {
    const board = defaultBoard()
    const toDoId = board.columns.find((c) => c.id === 'to-do')?.id ?? board.columns[0].id
    const doneId = board.columns.find((c) => c.id === 'done')?.id ?? board.columns[0].id
    const content = await fs.readFile(todoPath, 'utf8').catch(() => '')
    const now = Date.now()
    for (const line of content.split('\n')) {
      const m = line.match(/^(\s*)([-*+]) \[([ xX])\] (.+)$/)
      if (!m) continue
      const title = m[4].trim()
      if (!title) continue
      board.cards.push({
        id: newCardId(),
        title,
        description: '',
        comments: [],
        columnId: m[3].toLowerCase() === 'x' ? doneId : toDoId,
        priority: null,
        labels: [],
        dueDate: null,
        storyPoints: null,
        assignee: '',
        attributes: {},
        secretAttributes: [],
        createdAt: now,
        updatedAt: now
      })
    }
    return board
  }
}
function validateProjectName(name: string): string {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new Error(`Invalid project name: ${name}`)
  }
  return name.trim()
}

function validateNoteId(id: string): string {
  if (!id || id === '.' || id === '..' || id.includes('/') || id.includes('\\')) {
    throw new Error(`Invalid note id: ${id}`)
  }
  return id
}

/** All output files of a run: the `outputFiles` list, or the legacy `outputFile`. */
function outputFilesOf(run: ModuleRun | undefined): string[] {
  if (!run) return []
  if (Array.isArray(run.outputFiles) && run.outputFiles.length > 0) return run.outputFiles
  return run.outputFile ? [run.outputFile] : []
}

/** Parse the one-line `description:` front-matter of a skill markdown file (OpenAI skill-guide format). */
function parseSkillDescription(raw: string): string {
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n/)
  if (!m) return ''
  const line = m[1].split('\n').find((l) => /^description\s*:/i.test(l))
  return line ? line.replace(/^description\s*:\s*/i, '').trim() : ''
}

/** Strip the `description:` front-matter block, returning just the body content. */
function stripSkillFrontMatter(raw: string): string {
  const m = raw.match(/^---\s*\n[\s\S]*?\n---\s*\n?/)
  return m ? raw.slice(m[0].length) : raw
}

/** Parse the optional `enabled:` front-matter line; missing = enabled. */
function parseSkillEnabled(raw: string): boolean {
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n/)
  if (!m) return true
  const line = m[1].split('\n').find((l) => /^enabled\s*:/i.test(l))
  if (!line) return true
  const v = line
    .replace(/^enabled\s*:\s*/i, '')
    .trim()
    .toLowerCase()
  return v !== 'false' && v !== '0' && v !== 'no'
}

/** Serialize a skill to markdown using the OpenAI skill-guide front-matter (`name` + `description` + `enabled`). */
function renderSkillFile(
  name: string,
  description: string,
  content: string,
  enabled = true
): string {
  const desc = (description || '').trim().replace(/\s*\n+\s*/g, ' ')
  const body = (content || '').trim()
  return `---\nname: ${name}\ndescription: ${desc}\nenabled: ${enabled}\n---\n\n${body}${body ? '\n' : ''}`
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep)
}

/**
 * Recursively merge the contents of `src` into `dst` (both directories).
 * Directories are merged recursively; on a leaf-file collision both are kept —
 * the incoming file gets a `-2` (then `-3`, …) suffix, matching the codebase's
 * collision pattern. `dst` must already exist.
 */
async function mergeDir(src: string, dst: string): Promise<void> {
  const entries = await fs.readdir(src, { withFileTypes: true })
  for (const entry of entries) {
    const from = join(src, entry.name)
    const to = join(dst, entry.name)
    if (entry.isDirectory()) {
      if (await pathExists(to)) {
        const toStat = await fs.stat(to)
        if (!toStat.isDirectory()) await fs.unlink(to)
      }
      await fs.mkdir(to, { recursive: true })
      await mergeDir(from, to)
    } else if (entry.isSymbolicLink()) {
      await fs.unlink(to).catch(() => {})
      await fs.rename(from, to)
    } else {
      let candidate = to
      const ext = extname(entry.name)
      const stem = ext ? entry.name.slice(0, -ext.length) : entry.name
      let i = 2
      while (await pathExists(candidate)) {
        candidate = join(dst, `${stem}-${i++}${ext}`)
      }
      await fs.rename(from, candidate)
    }
  }
}

async function pathExists(path: string): Promise<boolean> {
  return fs
    .access(path)
    .then(() => true)
    .catch(() => false)
}

/** Append JSONL lines to a trace file, writing the header record first when the file is
 *  new. A legacy single-JSON trace is migrated to JSONL first so its entries are not lost. */
async function appendTraceFile(
  path: string,
  legacyPath: string,
  header: AiTraceHeader,
  lines: string[]
): Promise<void> {
  if (lines.length === 0) return
  let prefix = ''
  try {
    await fs.access(path)
  } catch {
    // new file — carry over a legacy single-JSON trace if one exists
    let legacyRaw: string | null = null
    try {
      legacyRaw = await fs.readFile(legacyPath, 'utf8')
    } catch {
      legacyRaw = null
    }
    if (legacyRaw !== null) {
      try {
        const legacy = JSON.parse(legacyRaw) as AiTraceFile
        if (legacy && typeof legacy.key === 'string' && Array.isArray(legacy.entries)) {
          const trace: AiTraceFile = {
            project: legacy.project,
            key: legacy.key,
            kind: legacy.kind,
            startedAt: legacy.startedAt,
            updatedAt: legacy.updatedAt,
            entries: legacy.entries
          }
          await fs.writeFile(path, traceToJsonl(trace), 'utf8')
          await fs.unlink(legacyPath).catch(() => {})
          await fs.access(path)
        }
      } catch {
        // corrupt legacy file — start fresh
      }
    }
    try {
      await fs.access(path)
    } catch {
      prefix = `${JSON.stringify(header)}\n`
    }
  }
  await fs.appendFile(path, prefix + lines.join('\n') + '\n', 'utf8')
}

/** Count the entry records in a (possibly legacy) trace file and report whether a
 *  `system` entry already exists — keeps `seq` monotonic and the system prompt traced
 *  once per file. */
async function traceMeta(
  path: string,
  legacyPath: string
): Promise<{ count: number; hasSystem: boolean }> {
  try {
    const raw = await fs.readFile(path, 'utf8')
    let count = 0
    let hasSystem = false
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      count++
      if (hasSystem) continue
      try {
        if ((JSON.parse(line) as AiTraceEntry).role === 'system') hasSystem = true
      } catch {
        // skip a corrupt line
      }
    }
    return { count: Math.max(0, count - 1), hasSystem }
  } catch {
    // no JSONL file yet — fall back to a legacy single-JSON trace
  }
  try {
    const legacy = JSON.parse(await fs.readFile(legacyPath, 'utf8')) as AiTraceFile
    const entries = Array.isArray(legacy?.entries) ? legacy.entries : []
    return { count: entries.length, hasSystem: entries.some((e) => e.role === 'system') }
  } catch {
    return { count: 0, hasSystem: false }
  }
}

/** Read a persisted JSONL trace file, populating its `path`. A legacy single-JSON trace
 *  is migrated to JSONL on first read. Returns null on missing/corrupt file. */
async function readTraceFile(path: string, legacyPath: string): Promise<AiTraceFile | null> {
  let raw: string | null = null
  try {
    raw = await fs.readFile(path, 'utf8')
  } catch {
    raw = null
  }
  if (raw !== null) {
    const trace = parseTraceJsonl(raw)
    if (!trace) return null
    trace.path = path
    return trace
  }
  try {
    const legacy = JSON.parse(await fs.readFile(legacyPath, 'utf8')) as AiTraceFile
    if (!legacy || typeof legacy.key !== 'string' || !Array.isArray(legacy.entries)) return null
    const trace: AiTraceFile = {
      project: legacy.project,
      key: legacy.key,
      kind: legacy.kind,
      startedAt: legacy.startedAt,
      updatedAt: legacy.updatedAt,
      entries: legacy.entries
    }
    await fs
      .writeFile(path, traceToJsonl(trace), 'utf8')
      .then(() => fs.unlink(legacyPath).catch(() => {}))
      .catch(() => {})
    trace.path = path
    return trace
  } catch {
    return null
  }
}

/** Parse a JSONL trace: the header record first, then one record per line. */
function parseTraceJsonl(raw: string): AiTraceFile | null {
  const lines = raw.split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return null
  let header: AiTraceHeader
  try {
    const first = JSON.parse(lines[0]!) as AiTraceHeader
    if (!first || first.type !== 'header' || typeof first.key !== 'string') return null
    header = first
  } catch {
    return null
  }
  const entries: AiTraceEntry[] = []
  for (let i = 1; i < lines.length; i++) {
    try {
      const entry = JSON.parse(lines[i]!) as AiTraceEntry
      if (entry && typeof entry.role === 'string') entries.push(entry)
    } catch {
      // skip a corrupt line
    }
  }
  const last = entries[entries.length - 1]
  return {
    project: header.project,
    key: header.key,
    kind: header.kind,
    startedAt: header.startedAt,
    updatedAt: last ? last.ts : header.startedAt,
    entries
  }
}

/** Serialize a trace to JSONL: the header record first, then one record per line. */
function traceToJsonl(trace: AiTraceFile): string {
  const header: AiTraceHeader = {
    type: 'header',
    project: trace.project,
    key: trace.key,
    kind: trace.kind,
    startedAt: trace.startedAt
  }
  return [JSON.stringify(header), ...trace.entries.map((e) => JSON.stringify(e))].join('\n') + '\n'
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  hash.update(await fs.readFile(path))
  return hash.digest('hex')
}

function deriveTitle(thread: ChatThread): string {
  const firstUser = thread.messages.find((m) => m.role === 'user')
  if (!firstUser) return 'Untitled chat'
  const clean = firstUser.content.replace(/\s+/g, ' ').trim()
  if (!clean) return 'Untitled chat'
  const words = clean.split(' ')
  const sliced = words.slice(0, 8).join(' ')
  return sliced.length > 60 ? `${sliced.slice(0, 60).trimEnd()}…` : sliced
}
