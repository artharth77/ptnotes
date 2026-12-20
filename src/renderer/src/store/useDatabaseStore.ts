import { create } from 'zustand'
import {
  type DatabaseAlterTableInput,
  type DatabaseCreateTableInput,
  type DatabaseInputValue,
  type DatabaseInsertRowInput,
  type DatabaseMeta,
  type DatabaseQueryResult,
  type DatabaseSchema,
  type DatabaseSort,
  type DatabaseSqlParam
} from '@shared/database'
import { slugify } from '@shared/slug'
import { friendlyError } from '../errors'

const lastDbKey = (project: string): string => `ptnotes:last-db:${project}`
const lastObjectKey = (project: string, dbId: string): string =>
  `ptnotes:last-db-object:${project}:${dbId}`

let querySeq = 0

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

  loadProject: (project: string) => Promise<void>
  refreshDatabases: () => Promise<void>
  selectDatabase: (id: string | null) => Promise<void>
  refreshSchema: () => Promise<void>
  selectObject: (name: string) => Promise<void>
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
  addRow: (values: DatabaseInsertRowInput['values']) => Promise<void>
  updateRow: (key: DatabaseSqlParam[], values: Record<string, DatabaseInputValue>) => Promise<void>
  deleteRow: (key: DatabaseSqlParam[]) => Promise<void>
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
            loadingDatabases: true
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
        queryError: null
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

  async selectDatabase(id) {
    const project = get().project
    if (!project) return
    querySeq++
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
      loadingQuery: false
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

  async selectObject(name) {
    const { project, activeDbId } = get()
    if (!project || !activeDbId) return
    localStorage.setItem(lastObjectKey(project, activeDbId), name)
    set({
      activeObject: name,
      result: null,
      search: '',
      filters: {},
      sort: null,
      page: 0,
      queryError: null
    })
    await get().refreshQuery()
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

  async addRow(values) {
    const { project, activeDbId, activeObject } = get()
    if (!project || !activeDbId || !activeObject) return
    await window.ptnotes.database.insertRow(project, activeDbId, {
      object: activeObject,
      values
    })
    await get().refreshQuery()
    await get().refreshDatabases()
  },

  async updateRow(key, values) {
    const { project, activeDbId, activeObject } = get()
    if (!project || !activeDbId || !activeObject) return
    await window.ptnotes.database.updateRow(project, activeDbId, {
      object: activeObject,
      key,
      values
    })
    await get().refreshQuery()
    await get().refreshDatabases()
  },

  async deleteRow(key) {
    const { project, activeDbId, activeObject, page, result } = get()
    if (!project || !activeDbId || !activeObject) return
    await window.ptnotes.database.deleteRow(project, activeDbId, {
      object: activeObject,
      key
    })
    if (page > 0 && result && result.rows.length === 1) set({ page: page - 1 })
    await get().refreshQuery()
    await get().refreshDatabases()
  }
}))
