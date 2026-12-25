import { create } from 'zustand'
import {
  type DatabaseAlterTableInput,
  type DatabaseCreateTableInput,
  type DatabaseInputValue,
  type DatabaseInsertRowInput,
  type DatabaseMeta,
  type DatabaseQueryResult,
  type DatabaseSavedQuery,
  type DatabaseSaveQueryInput,
  type DatabaseSaveViewInput,
  type DatabaseSchema,
  type DatabaseSort,
  type DatabaseSqlParam,
  type DatabaseSqlResult
} from '@shared/database'
import type { DatabaseForm, DatabaseSaveFormInput } from '@shared/databaseForms'
import { slugify } from '@shared/slug'
import { friendlyError } from '../errors'

const lastDbKey = (project: string): string => `ptnotes:last-db:${project}`
const lastObjectKey = (project: string, dbId: string): string =>
  `ptnotes:last-db-object:${project}:${dbId}`

let querySeq = 0
let sqlSeq = 0

export interface DatabaseState {
  project: string | null
  loadedProject: string | null
  databases: DatabaseMeta[]
  activeDbId: string | null
  schema: DatabaseSchema | null
  activeObject: string | null
  result: DatabaseQueryResult | null
  search: string
  filters: Record<string, string>
  sort: DatabaseSort | null
  page: number
  pageSize: number
  loadingDatabases: boolean
  loadingSchema: boolean
  loadingQuery: boolean
  error: string | null
  queryError: string | null
  consoleOpen: boolean
  savedQueries: DatabaseSavedQuery[]
  sqlText: string
  sqlResult: DatabaseSqlResult | null
  sqlError: string | null
  sqlRunning: boolean
  sqlLoadedQueryId: string | null
  sqlLoadedQueryName: string | null
  forms: DatabaseForm[]
  activeFormId: string | null

  loadProject: (project: string) => Promise<void>
  refreshDatabases: () => Promise<void>
  refreshAfterExternalWrite: () => Promise<void>
  restoreBackup: (filename: string) => Promise<void>
  selectDatabase: (id: string | null) => Promise<void>
  refreshSchema: () => Promise<void>
  refreshSavedQueries: () => Promise<void>
  refreshForms: () => Promise<void>
  selectObject: (name: string) => Promise<void>
  selectForm: (id: string) => Promise<void>
  saveForm: (input: DatabaseSaveFormInput) => Promise<void>
  autosaveForm: (input: DatabaseSaveFormInput) => Promise<void>
  renameForm: (id: string, name: string) => Promise<void>
  deleteForm: (id: string) => Promise<void>
  openConsole: (savedQueryId?: string) => void
  newQuery: () => void
  loadSavedQuery: (id: string) => void
  setSqlText: (value: string) => void
  runSql: (sqlOverride?: string) => Promise<void>
  saveQuery: (input: DatabaseSaveQueryInput) => Promise<void>
  deleteQuery: (id: string) => Promise<void>
  saveView: (input: DatabaseSaveViewInput) => Promise<void>
  deleteView: (name: string) => Promise<void>
  refreshQuery: () => Promise<void>
  setSearch: (value: string) => void
  setFilter: (column: string, value: string) => void
  clearFilters: () => void
  toggleSort: (column: string) => void
  setPage: (page: number) => void
  createDatabase: (name: string) => Promise<void>
  renameDatabase: (id: string, newName: string) => Promise<void>
  deleteDatabase: (id?: string) => Promise<void>
  createTable: (input: DatabaseCreateTableInput) => Promise<void>
  alterTable: (input: DatabaseAlterTableInput) => Promise<void>
  deleteTable: (name: string) => Promise<void>
  addRow: (values: DatabaseInsertRowInput['values'], objectName?: string) => Promise<void>
  updateRow: (
    key: DatabaseSqlParam[],
    values: Record<string, DatabaseInputValue>,
    objectName?: string
  ) => Promise<void>
  deleteRow: (key: DatabaseSqlParam[], objectName?: string) => Promise<void>
  deleteRows: (keys: DatabaseSqlParam[][], objectName?: string) => Promise<void>
}

function objectsOf(schema: DatabaseSchema | null): DatabaseSchema['tables'] {
  return schema ? [...schema.tables, ...schema.views] : []
}

export const useDatabaseStore = create<DatabaseState>((set, get) => ({
  project: null,
  databases: [],
  activeDbId: null,
  schema: null,
  activeObject: null,
  result: null,
  search: '',
  filters: {},
  sort: null,
  page: 0,
  pageSize: 100,
  loadedProject: null as string | null,
  loadingDatabases: false,
  loadingSchema: false,
  loadingQuery: false,
  error: null,
  queryError: null,
  consoleOpen: false,
  savedQueries: [],
  sqlText: '',
  sqlResult: null,
  sqlError: null,
  sqlRunning: false,
  sqlLoadedQueryId: null,
  sqlLoadedQueryName: null,
  forms: [],
  activeFormId: null,

  async loadProject(project) {
    if (get().loadedProject === project && get().project === project) return
    const switching = get().project !== project
    if (switching) querySeq++
    set(
      switching
        ? {
            project,
            loadedProject: null,
            databases: [],
            activeDbId: null,
            schema: null,
            activeObject: null,
            result: null,
            search: '',
            filters: {},
            sort: null,
            page: 0,
            error: null,
            queryError: null,
            loadingSchema: false,
            loadingQuery: false,
            loadingDatabases: true,
            consoleOpen: false,
            savedQueries: [],
            sqlText: '',
            sqlResult: null,
            sqlError: null,
            sqlRunning: false,
            sqlLoadedQueryId: null,
            sqlLoadedQueryName: null,
            forms: [],
            activeFormId: null
          }
        : { loadingDatabases: true, error: null }
    )
    let databases: DatabaseMeta[]
    try {
      databases = await window.ptnotes.database.listDatabases(project)
    } catch (e) {
      if (get().project === project) {
        set({ loadingDatabases: false, error: friendlyError(e) })
      }
      return
    }
    if (get().project !== project) return
    set({ databases, loadingDatabases: false, loadedProject: project })
    const state = get()
    const remembered = localStorage.getItem(lastDbKey(project))
    const nextId =
      state.activeDbId && databases.some((d) => d.id === state.activeDbId)
        ? state.activeDbId
        : remembered && databases.some((d) => d.id === remembered)
          ? remembered
          : (databases[0]?.id ?? null)
    if (nextId) await get().selectDatabase(nextId)
    else {
      querySeq++
      set({
        activeDbId: null,
        schema: null,
        activeObject: null,
        result: null,
        queryError: null,
        consoleOpen: false,
        savedQueries: [],
        sqlText: '',
        sqlResult: null,
        sqlError: null,
        sqlLoadedQueryId: null,
        sqlLoadedQueryName: null,
        forms: [],
        activeFormId: null
      })
    }
  },

  async refreshDatabases() {
    const project = get().project
    if (!project) return
    try {
      const databases = await window.ptnotes.database.listDatabases(project)
      if (get().project !== project) return
      set({ databases })
      if (get().activeDbId && !databases.some((d) => d.id === get().activeDbId)) {
        await get().selectDatabase(databases[0]?.id ?? null)
      }
    } catch (e) {
      set({ error: friendlyError(e) })
    }
  },

  async refreshAfterExternalWrite() {
    const { project, activeDbId } = get()
    if (!project) return
    await get().refreshDatabases()
    if (get().project !== project) return
    if (!activeDbId || get().activeDbId !== activeDbId) return
    await get().refreshSchema()
    if (get().project !== project || get().activeDbId !== activeDbId) return
    await Promise.all([get().refreshForms(), get().refreshSavedQueries()])
    if (get().activeObject) await get().refreshQuery()
  },

  async restoreBackup(filename) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const databases = await window.ptnotes.database.restoreBackup(project, activeDbId, filename)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ databases })
    const nextId = databases.some((d) => d.id === activeDbId)
      ? activeDbId
      : (databases[0]?.id ?? null)
    await get().selectDatabase(nextId)
  },

  async selectDatabase(id) {
    const project = get().project
    if (!project) return
    querySeq++
    sqlSeq++
    if (id) localStorage.setItem(lastDbKey(project), id)
    set({
      activeDbId: id,
      schema: null,
      activeObject: null,
      result: null,
      search: '',
      filters: {},
      sort: null,
      page: 0,
      error: null,
      queryError: null,
      loadingSchema: !!id,
      loadingQuery: false,
      consoleOpen: false,
      savedQueries: [],
      sqlText: '',
      sqlResult: null,
      sqlError: null,
      sqlRunning: false,
      sqlLoadedQueryId: null,
      sqlLoadedQueryName: null,
      forms: [],
      activeFormId: null
    })
    if (!id) return
    let schema: DatabaseSchema
    try {
      schema = await window.ptnotes.database.schema(project, id)
    } catch (e) {
      if (get().project === project && get().activeDbId === id) {
        set({ loadingSchema: false, error: friendlyError(e) })
      }
      return
    }
    if (get().project !== project || get().activeDbId !== id) return
    set({ schema, loadingSchema: false })
    void get().refreshSavedQueries()
    void get().refreshForms()
    const objects = objectsOf(schema)
    const remembered = localStorage.getItem(lastObjectKey(project, id))
    const next = objects.find((o) => o.name === remembered) ?? objects[0]
    if (next) await get().selectObject(next.name)
  },

  async refreshSchema() {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    try {
      const schema = await window.ptnotes.database.schema(project, activeDbId)
      if (get().project !== project || get().activeDbId !== activeDbId) return
      set({ schema })
      const objects = objectsOf(schema)
      if (get().activeObject && !objects.some((o) => o.name === get().activeObject)) {
        const next = objects[0]
        if (next) await get().selectObject(next.name)
        else {
          set({ activeObject: null, result: null })
        }
      }
    } catch (e) {
      set({ error: friendlyError(e) })
    }
  },

  async refreshSavedQueries() {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    try {
      const savedQueries = await window.ptnotes.database.listQueries(project, activeDbId)
      if (get().project !== project || get().activeDbId !== activeDbId) return
      set({ savedQueries })
    } catch (e) {
      if (get().project === project && get().activeDbId === activeDbId) {
        set({ error: friendlyError(e) })
      }
    }
  },

  async refreshForms() {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    try {
      const forms = await window.ptnotes.database.listForms(project, activeDbId)
      if (get().project !== project || get().activeDbId !== activeDbId) return
      const activeFormId = get().activeFormId
      set({ forms })
      if (activeFormId && !forms.some((f) => f.id === activeFormId)) {
        set({ activeFormId: null })
      }
    } catch (e) {
      if (get().project === project && get().activeDbId === activeDbId) {
        set({ error: friendlyError(e) })
      }
    }
  },

  async selectObject(name) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    sqlSeq++
    localStorage.setItem(lastObjectKey(project, activeDbId), name)
    set({
      activeObject: name,
      activeFormId: null,
      consoleOpen: false,
      result: null,
      search: '',
      filters: {},
      sort: null,
      page: 0,
      queryError: null,
      sqlRunning: false
    })
    await get().refreshQuery()
  },

  async selectForm(id) {
    const { project, activeDbId, forms } = get()
    if (!project || !activeDbId) return
    if (!forms.some((f) => f.id === id)) return
    querySeq++
    sqlSeq++
    set({
      activeFormId: id,
      activeObject: null,
      consoleOpen: false,
      result: null,
      search: '',
      filters: {},
      sort: null,
      page: 0,
      queryError: null,
      loadingQuery: false,
      sqlRunning: false,
      sqlResult: null,
      sqlError: null
    })
  },

  async saveForm(input) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const forms = await window.ptnotes.database.saveForm(project, activeDbId, input)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    const saved = forms.find((f) =>
      input.id ? f.id === input.id : f.name.toLowerCase() === input.name.trim().toLowerCase()
    )
    set({ forms })
    if (saved) await get().selectForm(saved.id)
  },

  async autosaveForm(input) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId || !input.id) return
    const forms = await window.ptnotes.database.saveForm(project, activeDbId, input)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ forms })
  },

  async renameForm(id, name) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const forms = await window.ptnotes.database.renameForm(project, activeDbId, id, name)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ forms })
  },

  async deleteForm(id) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const forms = await window.ptnotes.database.deleteForm(project, activeDbId, id)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({
      forms,
      activeFormId: get().activeFormId === id ? null : get().activeFormId
    })
  },

  openConsole(savedQueryId) {
    if (savedQueryId) {
      get().loadSavedQuery(savedQueryId)
      return
    }
    set({ consoleOpen: true, activeFormId: null })
  },

  newQuery() {
    sqlSeq++
    set({
      consoleOpen: true,
      activeFormId: null,
      sqlText: '',
      sqlResult: null,
      sqlError: null,
      sqlRunning: false,
      sqlLoadedQueryId: null,
      sqlLoadedQueryName: null
    })
  },

  loadSavedQuery(id) {
    const query = get().savedQueries.find((q) => q.id === id)
    if (!query) return
    sqlSeq++
    set({
      consoleOpen: true,
      activeFormId: null,
      sqlText: query.sql,
      sqlResult: null,
      sqlError: null,
      sqlRunning: false,
      sqlLoadedQueryId: query.id,
      sqlLoadedQueryName: query.name
    })
  },

  setSqlText(value) {
    set({ sqlText: value })
  },

  async runSql(sqlOverride) {
    const { project, activeDbId, sqlText, sqlRunning } = get()
    if (!project || !activeDbId || sqlRunning) return
    const statement = sqlOverride?.trim() ? sqlOverride : sqlText
    if (!statement.trim()) {
      set({ sqlError: 'Enter a SQL statement.' })
      return
    }
    const seq = ++sqlSeq
    set({ sqlRunning: true, sqlError: null, sqlResult: null })
    try {
      const result = await window.ptnotes.database.runSql(project, activeDbId, statement)
      if (seq !== sqlSeq || get().project !== project || get().activeDbId !== activeDbId) return
      set({ sqlResult: result, sqlRunning: false })
      if (result.hasWrite) {
        try {
          const schema = await window.ptnotes.database.schema(project, activeDbId)
          if (seq === sqlSeq && get().project === project && get().activeDbId === activeDbId) {
            set({ schema })
            const objects = objectsOf(schema)
            if (get().activeObject && !objects.some((o) => o.name === get().activeObject)) {
              set({ activeObject: objects[0]?.name ?? null, result: null })
            }
          }
        } catch {
          // Schema refresh is best-effort after a write.
        }
        await get().refreshForms()
        await get().refreshDatabases()
        if (get().activeObject) await get().refreshQuery()
      }
    } catch (e) {
      if (seq !== sqlSeq || get().project !== project || get().activeDbId !== activeDbId) return
      set({ sqlRunning: false, sqlError: friendlyError(e) })
    }
  },

  async saveQuery(input) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const savedQueries = await window.ptnotes.database.saveQuery(project, activeDbId, input)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    const wanted = input.name.trim().toLowerCase()
    const saved = savedQueries.find((q) => q.name.toLowerCase() === wanted)
    set({
      savedQueries,
      sqlLoadedQueryId: saved?.id ?? get().sqlLoadedQueryId,
      sqlLoadedQueryName: saved?.name ?? get().sqlLoadedQueryName
    })
  },

  async deleteQuery(id) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const savedQueries = await window.ptnotes.database.deleteQuery(project, activeDbId, id)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({
      savedQueries,
      sqlLoadedQueryId: get().sqlLoadedQueryId === id ? null : get().sqlLoadedQueryId,
      sqlLoadedQueryName: get().sqlLoadedQueryId === id ? null : get().sqlLoadedQueryName
    })
  },

  async saveView(input) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const schema = await window.ptnotes.database.saveView(project, activeDbId, input)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ schema })
    await get().refreshForms()
    await get().refreshDatabases()
    const target = schema.views.find(
      (v) => v.name.toLowerCase() === input.name.trim().toLowerCase()
    )
    if (target) await get().selectObject(target.name)
  },

  async deleteView(name) {
    const { project, activeDbId, activeObject } = get()
    if (!project || !activeDbId) return
    const schema = await window.ptnotes.database.deleteView(project, activeDbId, name)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ schema })
    await get().refreshForms()
    await get().refreshDatabases()
    const objects = objectsOf(schema)
    if (activeObject === name || !objects.some((o) => o.name === activeObject)) {
      const next = objects[0]
      if (next) await get().selectObject(next.name)
      else {
        sqlSeq++
        set({
          activeObject: null,
          result: null,
          search: '',
          filters: {},
          sort: null,
          page: 0,
          queryError: null,
          loadingQuery: false,
          consoleOpen: false
        })
      }
    }
  },

  async refreshQuery() {
    const { project, activeDbId, activeObject, filters, search, sort, page, pageSize } = get()
    if (!project || !activeDbId || !activeObject) return
    const seq = ++querySeq
    set({ loadingQuery: true, queryError: null })
    const request = {
      object: activeObject,
      filters: Object.entries(filters)
        .filter(([, value]) => value.trim().length > 0)
        .map(([column, value]) => ({
          column,
          op: 'contains' as const,
          value: value.trim()
        })),
      search: search.trim() || undefined,
      sort: sort ? [sort] : undefined,
      limit: pageSize,
      offset: page * pageSize
    }
    try {
      const result = await window.ptnotes.database.query(project, activeDbId, request)
      if (seq !== querySeq) return
      if (
        get().project !== project ||
        get().activeDbId !== activeDbId ||
        get().activeObject !== activeObject
      ) {
        return
      }
      set({ result, loadingQuery: false })
    } catch (e) {
      if (seq !== querySeq) return
      set({ loadingQuery: false, queryError: friendlyError(e) })
    }
  },

  setSearch(value) {
    set({ search: value, page: 0 })
  },

  setFilter(column, value) {
    set((state) => {
      const filters = { ...state.filters }
      if (value) filters[column] = value
      else delete filters[column]
      return { filters, page: 0 }
    })
  },

  clearFilters() {
    set({ filters: {}, search: '', page: 0 })
  },

  toggleSort(column) {
    const current = get().sort
    let sort: DatabaseSort | null
    if (!current || current.column !== column) sort = { column, direction: 'asc' }
    else if (current.direction === 'asc') sort = { column, direction: 'desc' }
    else sort = null
    set({ sort, page: 0 })
    void get().refreshQuery()
  },

  setPage(page) {
    set({ page: Math.max(0, page) })
    void get().refreshQuery()
  },

  async createDatabase(name) {
    const project = get().project
    if (!project) return
    const meta = await window.ptnotes.database.createDatabase(project, name)
    const databases = await window.ptnotes.database.listDatabases(project)
    if (get().project !== project) return
    set({ databases })
    await get().selectDatabase(meta.id)
  },

  async renameDatabase(id, newName) {
    const project = get().project
    if (!project) return
    const databases = await window.ptnotes.database.renameDatabase(project, id, newName)
    if (get().project !== project) return
    set({ databases })
    const newId = slugify(newName)
    if (get().activeDbId === id && databases.some((d) => d.id === newId)) {
      await get().selectDatabase(newId)
    }
  },

  async deleteDatabase(targetId) {
    const project = get().project
    const id = targetId ?? get().activeDbId
    if (!project || !id) return
    const databases = await window.ptnotes.database.deleteDatabase(project, id)
    if (get().project !== project) return
    set({ databases })
    if (get().activeDbId === id) {
      await get().selectDatabase(databases[0]?.id ?? null)
    }
  },

  async createTable(input) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const schema = await window.ptnotes.database.createTable(project, activeDbId, input)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ schema })
    const created = [...schema.tables, ...schema.views].find(
      (o) => o.name.toLowerCase() === input.name.trim().toLowerCase()
    )
    if (created) await get().selectObject(created.name)
  },

  async alterTable(input) {
    const { project, activeDbId, activeObject } = get()
    if (!project || !activeDbId) return
    const schema = await window.ptnotes.database.alterTable(project, activeDbId, input)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ schema })
    await get().refreshForms()
    await get().refreshDatabases()
    const target = objectsOf(schema).find(
      (o) => o.name.toLowerCase() === input.name.trim().toLowerCase()
    )
    if (target && (activeObject === input.object || get().activeObject === input.object)) {
      await get().selectObject(target.name)
    } else if (activeObject && !objectsOf(schema).some((o) => o.name === activeObject)) {
      const next = objectsOf(schema)[0]
      if (next) await get().selectObject(next.name)
      else set({ activeObject: null, result: null })
    }
  },

  async deleteTable(name) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    const schema = await window.ptnotes.database.deleteTable(project, activeDbId, name)
    if (get().project !== project || get().activeDbId !== activeDbId) return
    set({ schema })
    await get().refreshForms()
    await get().refreshDatabases()
    if (get().activeObject === name) {
      const next = objectsOf(schema)[0]
      if (next) await get().selectObject(next.name)
      else {
        querySeq++
        set({
          activeObject: null,
          result: null,
          search: '',
          filters: {},
          sort: null,
          page: 0,
          queryError: null,
          loadingQuery: false
        })
      }
    }
  },

  async addRow(values, objectName) {
    const { project, activeDbId, activeObject } = get()
    const object = objectName ?? activeObject
    if (!project || !activeDbId || !object) return
    await window.ptnotes.database.insertRow(project, activeDbId, {
      object,
      values
    })
    await get().refreshQuery()
    await get().refreshDatabases()
  },

  async updateRow(key, values, objectName) {
    const { project, activeDbId, activeObject } = get()
    const object = objectName ?? activeObject
    if (!project || !activeDbId || !object) return
    await window.ptnotes.database.updateRow(project, activeDbId, {
      object,
      key,
      values
    })
    await get().refreshQuery()
    await get().refreshDatabases()
  },

  async deleteRow(key, objectName) {
    const { project, activeDbId, activeObject, page, result } = get()
    const object = objectName ?? activeObject
    if (!project || !activeDbId || !object) return
    await window.ptnotes.database.deleteRow(project, activeDbId, {
      object,
      key
    })
    if (page > 0 && activeObject === object && result && result.rows.length === 1) {
      set({ page: page - 1 })
    }
    await get().refreshQuery()
    await get().refreshDatabases()
  },

  async deleteRows(keys, objectName) {
    const { project, activeDbId, activeObject } = get()
    const object = objectName ?? activeObject
    if (!project || !activeDbId || !object || keys.length === 0) return
    let failure: unknown = null
    for (const key of keys) {
      try {
        await window.ptnotes.database.deleteRow(project, activeDbId, {
          object,
          key
        })
      } catch (e) {
        failure = e
        break
      }
    }
    if (get().project !== project || get().activeDbId !== activeDbId) {
      if (failure) throw failure
      return
    }
    await get().refreshQuery()
    const after = get()
    if (after.result && after.result.rows.length === 0 && after.page > 0) {
      const lastPage =
        after.result.total > 0 ? Math.max(0, Math.ceil(after.result.total / after.pageSize) - 1) : 0
      if (lastPage !== after.page) {
        set({ page: lastPage })
        await get().refreshQuery()
      }
    }
    await get().refreshDatabases()
    if (failure) throw failure
  }
}))
