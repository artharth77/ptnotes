import { promises as fs } from 'fs'
import { PTNotesService } from './service/PTNotesService'
import { registerProjectIpc, registerNoteIpc, registerChatIpc } from './ipc'
import { registerKanbanIpc } from './ipc/kanban'
import { registerPlannerIpc } from './ipc/planner'
import { registerSnapshotsIpc } from './ipc/snapshots'
import { registerDashboardIpc } from './ipc/dashboard'
import { registerAiIpc, createSessionRegistry } from './ipc/ai'
import { registerFilesIpc } from './ipc/files'
import { registerGalleryIpc } from './ipc/gallery'
import { registerSettingsIpc } from './ipc/settings'
import { registerSkillsIpc } from './ipc/skills'
import { registerModulesIpc } from './ipc/modules'
import { registerDiagramsIpc } from './ipc/diagrams'
import { registerInfographicIpc } from './ipc/infographic'
import { registerToolsetsIpc } from './ipc/toolsets'
import { registerMcpIpc } from './ipc/mcp'
import { registerMcpServerIpc } from './ipc/mcpServer'
import { getMcpServerStore } from './mcp/servers'
import { getMcpClientManager } from './mcp/external'
import { getMcpServerHost } from './mcp/server'
import { registerBotsIpc } from './ipc/bots'
import { registerJobsIpc } from './ipc/jobs'
import { DatabaseStore } from './database/store'
import { registerDatabaseIpc } from './ipc/database'
import { shutdownDatabaseRunner } from './database/runner'
import { BotsStore } from './bots/db'
import { JobsStore } from './jobs/db'
import { JobScheduler } from './jobs/scheduler'
import { ScheduleJobRunner } from './jobs/runner'
import { GlobalJobRunner } from './jobs/globalRunner'
import { GLOBAL_PROJECT_KEY } from '@shared/scheduleJobs'
import { GroupChatManager } from './bots/orchestrator'
import { createBotTaskModule } from './bots/botTask'
import { ModuleRegistry } from './modules/registry'
import { ModuleRunManager } from './modules/runs'
import { buildStartModuleTool, buildWaitModulesTool } from './modules/tool'
import { shutdownChartRenderer } from './modules/shared/chartRenderer'
import { shutdownDiagramRenderer } from './modules/shared/diagramRenderer'
import { shutdownInfographicRenderer } from './modules/shared/infographicRenderer'
import { shutdownPdfRenderer } from './pdf/pdfRenderer'
import { close as closeBrowser } from './mcp/browser'
import type { PTTool } from './ai/tools'
import { isLocalEndpoint } from './ai/chatSession'
import { createPptxModule } from './modules/pptx'
import { createInfographicModule } from './modules/infographic'
import { createDocxModule } from './modules/docx'
import { createXlsxModule } from './modules/xlsx'
import { createSubagentModule } from './modules/subagent'
import { SettingsStore } from './settings'
import { AIConfigStore } from './ai/config'
import { broadcast } from './rpc/bus'
import { getHostPaths } from './host'
import { expandHome } from './host/paths'

export interface Core {
  service: PTNotesService
  stop(): Promise<void>
}

export interface InitCoreOptions {
  /** Pins the project root (same setting as Settings ▸ Storage). */
  docPath?: string
}

/**
 * Everything the hosts share: stores, services, bots/jobs/modules and the RPC
 * registrations. No windows, menus or native dialogs — those stay desktop-only.
 */
export async function initCore(options: InitCoreOptions = {}): Promise<Core> {
  const settingsStore = new SettingsStore()
  let settings = await settingsStore.load()
  const docPath = options.docPath?.trim()
  if (docPath) {
    const target = expandHome(docPath)
    await fs.mkdir(target, { recursive: true })
    if (target !== settings.rootDir) {
      settings = await settingsStore.save({ ...settings, rootDir: target })
      console.log(`  Project root:  ${target}`)
    }
  }
  const service = new PTNotesService(settings.rootDir, undefined, settingsStore)
  await service.migrateLegacyFolders()
  const configStore = new AIConfigStore()
  await getMcpServerStore(getHostPaths().userData).load()
  await getMcpServerHost().reconfigure(settings.mcpServer!, service)

  const { setDefaultHeadless, setDefaultMaximize, setDefaultIgnoreHttpsErrors } =
    await import('./mcp/browser')
  setDefaultHeadless(!!settings.browserHeadless)
  setDefaultMaximize(!!settings.browserMaximize)
  setDefaultIgnoreHttpsErrors(!!settings.browserIgnoreHttpsErrors)

  const moduleRegistry = new ModuleRegistry()
  moduleRegistry.register(createSubagentModule())
  moduleRegistry.register(createPptxModule())
  moduleRegistry.register(createInfographicModule())
  moduleRegistry.register(createDocxModule())
  moduleRegistry.register(createXlsxModule())
  const groupChatManagerRef: { current?: GroupChatManager } = {}
  const moduleManager = new ModuleRunManager(
    service,
    configStore,
    moduleRegistry,
    (evt) => {
      groupChatManagerRef.current?.handleModuleEvent(evt)
      broadcast('modules:event', evt)
    },
    undefined,
    settingsStore
  )
  const toolsProvider = async (): Promise<PTTool[]> => {
    const current = await settingsStore.load()
    const { buildChatTools } = await import('./mcp/toolsets')
    return [
      buildStartModuleTool(moduleManager, moduleRegistry, current.disabledModules ?? []),
      buildWaitModulesTool(moduleManager),
      ...(await buildChatTools(current.disabledToolsets ?? [], service, settingsStore))
    ]
  }

  // Bots group chat: global bot library (userData/bots.db) + per-project group chats
  const botsStore = new BotsStore(() => service.root, getHostPaths().userData)
  moduleRegistry.register(
    createBotTaskModule(moduleManager, moduleRegistry, settings.disabledModules ?? [])
  )
  const groupChatManager = new GroupChatManager({
    store: botsStore,
    configStore,
    moduleManager,
    broadcast: (evt) => broadcast('bots:event', evt)
  })
  groupChatManagerRef.current = groupChatManager

  // Scheduled jobs: per-project SQLite (`<project>/.data/jobs/jobs.db`) + a minute-tick
  // scheduler that fires tool-capable background AI runs per project. Global-scope
  // jobs live in the root-level `<root>/.data/jobs/` and fan out to every project.
  const jobsStore = new JobsStore(() => service.root)
  const databaseStore = new DatabaseStore(() => service.root)
  const jobAbortController = new AbortController()
  const listProjectNames = async (): Promise<string[]> => {
    await service.ensureRoot()
    const entries = await fs.readdir(service.root, { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name)
  }
  const jobScheduler = new JobScheduler({
    listProjects: listProjectNames,
    store: jobsStore,
    runnerFor: (project) => {
      if (project === GLOBAL_PROJECT_KEY) {
        return {
          run: async (job, run) => {
            const runner = new GlobalJobRunner({
              listProjects: listProjectNames,
              service,
              configStore,
              moduleManager,
              moduleRegistry,
              disabledModules: (await settingsStore.load()).disabledModules ?? [],
              db: jobsStore,
              signal: jobAbortController.signal
            })
            return runner.run(job, run)
          }
        }
      }
      return {
        run: async (job, run) => {
          const runner = new ScheduleJobRunner({
            project,
            service,
            configStore,
            moduleManager,
            moduleRegistry,
            disabledModules: (await settingsStore.load()).disabledModules ?? [],
            db: jobsStore,
            signal: jobAbortController.signal
          })
          return runner.run(job, run)
        }
      }
    },
    broadcast: (evt) => broadcast('jobs:event', evt),
    aiConfigured: async () => {
      const cfg = await configStore.load()
      return !!cfg.model && (!!cfg.apiKey || isLocalEndpoint(cfg.baseUrl))
    }
  })
  jobScheduler.start()

  const registry = createSessionRegistry(service, configStore, toolsProvider, async () => {
    const { buildPromptSection } = await import('./mcp/toolsets')
    const current = await settingsStore.load()
    return buildPromptSection(current.disabledToolsets ?? [])
  })
  registerProjectIpc(service)
  registerNoteIpc(service)
  registerKanbanIpc(service)
  registerChatIpc(service)
  registerPlannerIpc(service)
  registerSnapshotsIpc(service)
  registerDashboardIpc(service)
  registerAiIpc(registry, configStore, service)
  registerFilesIpc(service, registry, configStore)
  registerGalleryIpc(service)
  registerSettingsIpc(service, settingsStore, (newRoot) => {
    botsStore.setRootDir(newRoot)
    jobsStore.setRootDir(newRoot)
    databaseStore.setRootDir(newRoot)
    groupChatManager.closeAll()
  })
  registerSkillsIpc(service)
  registerModulesIpc(moduleManager, settingsStore, moduleRegistry)
  registerToolsetsIpc(settingsStore)
  registerMcpIpc()
  registerMcpServerIpc(service, settingsStore)
  registerBotsIpc(botsStore, groupChatManager, moduleManager)
  registerJobsIpc(jobsStore, jobScheduler)
  registerDatabaseIpc(databaseStore)

  registerDiagramsIpc()
  registerInfographicIpc()

  const stop = async (): Promise<void> => {
    await moduleManager.cancelActive()
    groupChatManager.closeAll()
    botsStore.closeAll()
    jobAbortController.abort()
    jobScheduler.stop()
    await closeBrowser()
    await getMcpClientManager().closeAll()
    await getMcpServerHost().stop()
    shutdownChartRenderer()
    shutdownDiagramRenderer()
    shutdownInfographicRenderer()
    shutdownPdfRenderer()
    shutdownDatabaseRunner()
  }

  return { service, stop }
}
