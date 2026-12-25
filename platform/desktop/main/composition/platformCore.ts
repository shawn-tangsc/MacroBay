import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { app, safeStorage, screen, shell } from 'electron'
import { join } from 'node:path'

import { createElectronSecretVault } from '../../../secrets'
import { redactText } from '../../../secrets/redaction/redactText'
import { createAppLog, type AppLog } from '../../../observability/logging/appLog'
import { configureHallStreamLog, HALL_STREAM_LOG_FILE_NAME } from '../../../agent-hall/runtime/hallStreamLog'
import { configureDshDailyUsageLog } from '../../../ai/agent/frameworks/dsh/dshDailyUsage'
import { createGuardedOpenExternal } from '../openExternalGuard'
import { createStartupQuietWindow } from '../../../jobs/runtime/startupQuietWindow'
import { startWorkResultFallback } from './dshWorkFallback'
import { migrateLegacyDshUserData } from './dshUserDataMigration'
import { startMainEventLoopProbe } from '../mainEventLoopLag'
import type { WindowPlacement, AppLanguage } from '../../../settings/schema/appSettings'
import type { SettingsStore } from '../../../settings/store/settingsStore'
import { MAIN_WINDOW_PROFILE, resolveWindowPlacement, type AgentWindowBounds, type AgentWindowWorkArea } from '../window/agentWindowState'

let platformLogRef: AppLog | null = null
let openExternalRef: { open: (url: string, source?: string) => Promise<void> } | null = null
let settingsStoreRef: SettingsStore | null = null

/** 取平台日志（由 createPlatformCore 装配时登记）：旁路等切片留具名日志，不各自再开写入器。 */
export function getPlatformLog(): AppLog {
  if (platformLogRef === null) throw new Error('platform-log-unavailable')
  return platformLogRef
}

/** Agent 独立窗口的外链出口：与主窗同一个带闸门的实例（由 createPlatformCore 装配时登记）。 */
export function openExternalFromAgentWindow(url: string): void {
  void openExternalRef?.open(url, 'agent-window')
}

/** 读者当前界面语言（从设置读；读不到回落中文）。 */
export async function currentPlatformLanguage(): Promise<AppLanguage> {
  if (settingsStoreRef === null) return 'zh-CN'
  return (await settingsStoreRef.readStartup()).language
}

/** 读独立 Agent 窗口上次保存的位置尺寸（还没存过返回 null）。 */
export async function loadAgentWindowPlacement(): Promise<WindowPlacement | null> {
  if (settingsStoreRef === null) return null
  const settings = await settingsStoreRef.readStartup()
  return settings.agentWindow.placement
}

/** 读主窗上次保存的位置尺寸（还没存过返回 null）。 */
export async function loadMainWindowPlacement(): Promise<WindowPlacement | null> {
  if (settingsStoreRef === null) return null
  const settings = await settingsStoreRef.readStartup()
  return settings.mainWindow.placement
}

/**
 * 写独立 Agent 窗口的位置尺寸：失败只记日志，不影响窗口本身。
 * 故意不调 notifyCommitted：位置不是设置语义变化，不该触发主题/代理等宿主同步。
 */
export function saveAgentWindowPlacement(placement: WindowPlacement): void {
  if (settingsStoreRef === null) return
  void settingsStoreRef.update({ agentWindow: { placement } }).catch((error) => {
    try {
      getPlatformLog().log('warn', 'agent-window.placement-save-failed', {
        reason: error instanceof Error ? error.message : String(error)
      })
    } catch {
      /* 日志口不可用也不影响窗口 */
    }
  })
}

/** 写主窗的位置尺寸：与独立窗口同一口径（失败只记日志、故意不 notify）。 */
export function saveMainWindowPlacement(placement: WindowPlacement): void {
  if (settingsStoreRef === null) return
  void settingsStoreRef.update({ mainWindow: { placement } }).catch((error) => {
    try {
      getPlatformLog().log('warn', 'main-window.placement-save-failed', {
        reason: error instanceof Error ? error.message : String(error)
      })
    } catch {
      /* 日志口不可用也不影响窗口 */
    }
  })
}

/** 当前所有显示器的工作区与主屏工作区（恢复位置时做越界夹取）。 */
export function readWindowWorkAreas(): { workAreas: AgentWindowWorkArea[]; primary: AgentWindowWorkArea } {
  return {
    workAreas: screen.getAllDisplays().map((display) => ({ id: display.id, ...display.workArea })),
    primary: screen.getPrimaryDisplay().workArea
  }
}

/** 一个矩形此刻实际落在哪块显示屏（保存 displayId 用；取不到返回 undefined）。 */
export function displayIdForBounds(bounds: AgentWindowBounds): number | undefined {
  try {
    return screen.getDisplayMatching(bounds).id
  } catch {
    return undefined
  }
}
import { registerBootMarkSink } from '../../window/bootMarks'
import { markRendererFirstFrame, isRendererFirstFrameMessage } from '../../window/rendererFirstFrame'
import { markRendererFirstReadSettled, isRendererDashboardReadSettledMessage } from '../../window/rendererFirstRead'
import { registerRendererProcessDiagnosticListener } from '../../window/rendererProcessDiagnostics'
import { createSettingsStore } from '../../../settings/store/settingsStore'
import { createJsonFileStorage } from '../../../storage/jsonFileStorage'
import { createDefaultAppSettings } from '../../../settings/schema/appSettings'
import { createRendererProcessLog } from '../../window/rendererProcessLog'
import { createShellTimeZoneProvider } from '../shellTimeZone'
import { createProviderStore } from '../../../ai/providers/providerStore'
import { createProviderSqliteStorage } from '../../../ai/providers/storage/providerSqliteStorage'
import { createMainWindowHost } from '../window/mainWindow'
import { createMainWindow, loadMainWindowRenderer } from '../../window/createMainWindow'
import { ensureWritableTempDirectory } from '../ensureWritableTempDirectory'
import { markTempDirectoryVerified } from '@platform/storage/sqlite/tempDirectoryReadiness'
import { getPanelWorkspaceForDisposal } from './slots'

export type PlatformCorePorts = Readonly<{
  userDataPath: string
  appVersion: string
  platform: string
  workspaceTestFixtures: ReturnType<typeof import('../workspaceTestFixtures').resolveWorkspaceTestFixtures>
}>

export function createPlatformCore(ports: PlatformCorePorts) {
  const { userDataPath, appVersion, platform, workspaceTestFixtures } = ports

// 临时目录必须在任何 SQLite 打开之前确认可写：受限会话里 TEMP/TMP 可能指向 `D:\tmp`
// 这类建不出来的目录，SQLite 建临时文件会返回 `unable to open database file`，
// 崩在启动迁移上（见 ensureWritableTempDirectory 的注释）。
const writableTempDirectory = ensureWritableTempDirectory({
  osTempDirectory: tmpdir(),
  fallbackDirectory: join(userDataPath, 'tmp'),
  environment: process.env,
  setPath: (name, value) => app.setPath(name, value)
})
// 闸门在这里打开：此后才允许任何 SQLite 打开（见 openSqliteDatabase 里那段注释）。
markTempDirectoryVerified()
const platformDataDirectory = join(userDataPath, 'platform')
mkdirSync(platformDataDirectory, { recursive: true })
// 日志口先建：设置存储要把「读到一个类型不认识的字段」记进去，而那张白名单此前把
// `channelEvents` / `surfaceSelections` 静默丢了一版又一版——保留未知字段是第一半，
// 「见到就记一条、每个名字只记一次」是第二半，两半都要有落点。
const appLog = createAppLog({
  directory: join(userDataPath, 'logs'),
  redact: (text) => redactText(text).text
})
platformLogRef = appLog
// zsh 流水落盘：应用日志目录下 24h 滚动文件；落盘/读取失败只记 app.log，不阻塞主流程。
configureHallStreamLog({
  filePath: join(userDataPath, 'logs', HALL_STREAM_LOG_FILE_NAME),
  log: (level, event, fields) => appLog.log(level, event, fields)
})
// 首页「DSH 全天总用量」主进程日志只记 reasonCode 与耗时（不记路径/明细/原文）。
configureDshDailyUsageLog((level, event, fields) => appLog.log(level, event, fields))
// N2：DSH 用户数据目录迁移必须早于任何读取 DSH 根的装配（下面 startWorkResultFallback 默认开启）。
// 失败只记具名错误、不抛：旧目录原样保留，回退版本即可继续用；新目录不会被半截数据占住。
const dshUserDataMigration = migrateLegacyDshUserData({ userDataPath })
if (dshUserDataMigration.status === 'migrated') {
  appLog.log('info', 'dsh.data-dir-migrated', {
    from: dshUserDataMigration.from,
    to: dshUserDataMigration.to,
    keptOld: true
  })
} else if (dshUserDataMigration.status === 'failed') {
  appLog.log('error', 'dsh.data-dir-migration-failed', {
    from: dshUserDataMigration.from,
    to: dshUserDataMigration.to,
    reason: dshUserDataMigration.reason
  })
}
/**
 * 事件循环迟滞探针（只读诊断）：每 200ms 量一次实际漂移，>50ms 才写一行 `main.event-loop-lag {lagMs}`。
 * 把「日志空窗 = 有同步长任务」的推断变成可指认的数字；正常零噪音。`MACROBAY_EVENT_LOOP_PROBE=0` 可关。
 * 入口在装配里起一次（早于首帧，覆盖整段启动），退出时清掉。
 */
const stopEventLoopProbe = startMainEventLoopProbe({ log: appLog.log })
app.once('will-quit', () => { stopEventLoopProbe() })
// 启动时间线打点（`window/bootMarks.ts`）与其它启动事件同一个日志、同一个时钟。
registerBootMarkSink((mark, at) => appLog.log('info', 'boot.mark', { mark, at }))
/**
 * 启动静默窗（2026-12-09 首页 loading 很久）：首帧之后 10 秒内后台作业不启动。
 * 首帧之前不关窗——没人等界面，也就没有「后台抢首页 IPC」这回事。
 */
const startupQuietWindow = createStartupQuietWindow({
  onDeferred: (info) => appLog.log('info', 'startup.deferred', info)
})
// 首帧从「一行日志」变成「可以等」：渲染层打出 `first-frame` 时唤醒等待者（`waitForRendererFirstFrame`）。
// 启动早期的长任务（源采集等）挂在它后面，别和首帧抢主线程。判据只看结构化字段。
registerRendererProcessDiagnosticListener((event) => {
  if (event.event !== 'console-message') return
  if (isRendererFirstFrameMessage(event.message)) {
    markRendererFirstFrame()
    startupQuietWindow.arm()
    return
  }
  // 看板第一张卡的首轮读落定（2026-12-25）：启动迁移等它之后再跑，别挡在首读前面。
  if (isRendererDashboardReadSettledMessage(event.message)) markRendererFirstReadSettled()
})
const settingsStore = createSettingsStore(
  createJsonFileStorage(join(userDataPath, 'platform', 'settings.json'), createDefaultAppSettings()),
  {
    onUnknownNotificationField: (field) => {
      appLog.log('warn', 'settings.unknown-notification-field', { field })
    }
  }
)
settingsStoreRef = settingsStore
/** 主进程唯一的「读者时区」来源；任务排期、免打扰、日报调度、分析展示都从这里取。 */
const shellTimeZone = createShellTimeZoneProvider({ settings: settingsStore })
const providerSecretVault = createElectronSecretVault({
  directory: join(userDataPath, 'platform', 'secrets'),
  safeStorage
})
// PLAT-72：供应商/模型改为 SQLite 行级存储；旧的 `platform/model-providers.json` 已废弃，
// 代码不再读取、不删除、不改名 —— 原样留在磁盘上作为用户的备份（用户按需自行清理）。
const providerStore = createProviderStore(
  createProviderSqliteStorage({ path: join(userDataPath, 'platform', 'model-providers.sqlite') }),
  providerSecretVault,
  // 配置变更与内存重读各一行（用户 2026-12-11）：能看出改了哪家、地址是哪个 host，密钥不进日志。
  { log: (event, fields) => appLog.log('info', event, fields === undefined ? {} : { ...fields }) }
)
appLog.log('info', 'app.start', { version: appVersion, platform })
if (writableTempDirectory.redirected) {
  // 只在真的换了目录时记一行：正常机器上启动日志不因此变吵，出问题时又能看出换过。
  appLog.log('warn', 'app.temp.redirected', {
    directory: writableTempDirectory.directory,
    osTempError: writableTempDirectory.osTempError
  })
}
const rendererProcessLog = createRendererProcessLog(appLog)

/**
 * 外链的**唯一出口**：每次打开都留一行 `app.open-external`，同一地址 5 秒内只开一次、
 * 10 分钟最多 3 次（2026-12-09「疯狂跳 Chrome」那次的观测与止血）。
 */
const openExternal = createGuardedOpenExternal({
  log: appLog.log,
  open: (url) => shell.openExternal(url)
})
openExternalRef = openExternal

/**
 * 派活结果兜底（2026-12-10，开关 `MACROBAY_WORK_RESULT_FALLBACK`，**默认 on**，写 `off` 才关）：
 * 只读打开旁路自己的协调库，找「归档但父活还活着 / 结果行超 30 秒没被读」的单子，
 * 按名字把结果补投给交办人的**当前**会话。库读不到就跳过本轮，不影响任何别的功能。
 */
const stopWorkResultFallback = startWorkResultFallback({ userDataPath, log: (event, fields) => { appLog.log('info', event, fields) } })

/** 主窗持有者：建窗、窗口事件、两个取窗口函数（加载/挂载时机由它自己掌握）。 */
const mainWindowHost = createMainWindowHost({
  createWindow: async () => {
    const saved = await loadMainWindowPlacement()
    const areas = readWindowWorkAreas()
    const placement = resolveWindowPlacement(saved, areas.workAreas, areas.primary, MAIN_WINDOW_PROFILE)
    return await createMainWindow({
      openExternal: (url) => { void openExternal.open(url, 'main-window') },
      bounds: placement.bounds,
      minWidth: placement.minWidth,
      minHeight: placement.minHeight,
      maximized: placement.maximized
    })
  },
  savePlacement: saveMainWindowPlacement,
  displayIdFor: displayIdForBounds,
  loadRenderer: (window) => loadMainWindowRenderer(window),
  logRendererEvent: (event) => rendererProcessLog.write(event),
  getWorkspace: () => getPanelWorkspaceForDisposal()
})

  return { platformDataDirectory, settingsStore, shellTimeZone, providerSecretVault, providerStore, appLog, rendererProcessLog, openExternal, startupQuietWindow, stopWorkResultFallback, mainWindowHost, workspaceTestFixtures, appVersion }
}
