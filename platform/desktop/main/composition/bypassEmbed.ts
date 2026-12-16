import { execFileSync, spawn } from 'node:child_process'

import type { BrowserWindow, IpcMain } from 'electron'

import { nativeTheme, session } from 'electron'

import { clearLoopbackCookies, createBypassEmbedHost } from '../bypassEmbed/bypassEmbedHost'
import { createBypassEmbedThemeSync, type BypassEmbedThemeMode } from '@platform/ai/agent/frameworks/dsh/bypassEmbedAppearance'
import { createBypassEmbedProcess } from '@platform/ai/agent/frameworks/dsh/bypassEmbedProcess'
import { createHostSync } from '@platform/ai/agent/frameworks/dsh/bypassEmbedHostSync'
import { createPresetSync, readSharedWritingBlock, startupPresetSync } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPresetSync'
import { ensureAgentPresets } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPresets'
import { startHostAfterPresetSync } from './bypassEmbedStartupStart'
import type { PresetWriteResult } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPresets'
import { resolveBypassEmbedConfig } from '@platform/ai/agent/frameworks/dsh/bypassEmbedConfig'
import { getPlatformLog } from './platformCore'
import { productSkillsRootOf } from '@platform/ai/agent/frameworks/dsh/bypassEmbedProductSkills'
import { getPlatformFetch } from '../../../network/platformFetch'
import { dshProcessAccess } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'
import { registerBypassEmbedIpc } from '@platform/ai/agent/frameworks/dsh/registerBypassEmbedIpc'
import { bootstrapGroupTaskRooms } from '@platform/ai/agent/frameworks/dsh/bypassEmbedHostRoomBootstrap'
import { createBypassEmbedCredentialSource, type BypassEmbedProviderSummary } from '@platform/ai/agent/frameworks/dsh/bypassEmbedCredential'
import { resolveActiveProxy } from '../../../network/activeProxyState'
import { installChannelAnswerSource } from '../bypassEmbed/bypassEmbedChannelAnswerSource'
import { dsBotPresetEnabled } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBot'
import { dsBotBundlePath } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotInstall'
import { CHANNEL_BOT_NAME, CHIEF_NAME, readRosterMap, sessionDirBytes, sessionDirExists } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotRoster'
import { readBotsForRoster } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotRosterInputs'
import { createDshBotPost } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotPost'
import { checkStaleWorkAfterChannelTurn, checkStaleWorkOnStartup } from './staleWorkWiring'
import { readGeneratedBypassRoles } from '@platform/ai/agent/frameworks/dsh/bypassEmbedGeneratedRoles'
import { startNewPartOnReady } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotNewPart'
import { hideSelfCheckBotOnReady } from '@platform/ai/agent/frameworks/dsh/bypassEmbedSelfCheckHidden'
import { createBypassMcpToolsProvider } from './bypassMcpToolsProvider'
import { runDsBotStartupOnce } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotStartupOnce'
import { createBypassRosterIpcApi } from '@platform/ai/agent/frameworks/dsh/bypassEmbedRosterApi'
import { registerBypassRosterIpc } from '@platform/ai/agent/frameworks/dsh/bypassEmbedRosterIpc'
import { BYPASS_PRESETS } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPresets'
import { createDshPortSelfCheck } from '@platform/ai/agent/frameworks/dsh/dshPortSelfCheck'
import { runDailySelfCheck } from '@platform/ai/agent/frameworks/dsh/dshSelfCheckBot'
import { createDshEnsureRunning, type DshEnsureOutcome, type DshProcessState } from '@platform/ai/agent/frameworks/dsh/dshEnsureRunning'
import type { DshInvocationPort } from '@platform/ai/agent/frameworks/dsh/dshInvocationPort'
import { createBypassEmbedDshEndpoint, createBypassEmbedDshPort, createDshStarter, createLoopbackCookieSweepOnce, createSessionAuthCookieReader, registerBypassEmbedDshAccess } from './bypassEmbedDshPort'
import { startIntelligenceMcpServer, stopIntelligenceMcpServer } from '../mcp/intelligenceMcpServer'
import { resolveProductMcpTools } from '../mcp/productMcpTools'
import { selectBypassOrphans, type BypassProcessSnapshot } from '@platform/ai/agent/frameworks/dsh/bypassEmbedWorkspace'
import { startBypassEmbedHostAfterFirstFrame } from './bypassEmbedStartupStart'
import { chiefAvatarOf } from '@platform/ai/agent/frameworks/dsh/bypassEmbedChiefAvatar'
import { perfProbeEnabled } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPerfProbe'
import { join } from 'node:path'

/**
 * Owner: platform/desktop/main/composition。
 *
 * 旁路的唯一装配点：进程 + 视图 + IPC，一次接好。**不 import 现有 agent/assistant 模块**
 * （设计稿 §6 判据二），也不写账本（判据三）。
 *
 * 可逆判据落在「不调 `create` 就什么都没有」：本文件不 spawn、不建 view、不 mkdir——
 * 那些都发生在用户第一次点菜单、渲染层调 `attach` 之后。
 */

export type BypassEmbedComposition = {
  register: (ipcMain: Pick<IpcMain, 'handle' | 'on'>) => void
  /** 退出路径：摘视图、杀子进程。不写日志、不落盘。 */
  dispose: () => void
  /**
   * 用 DSH 跑任务的运行时入口（日报 runner 就取这个）：**地址按需拉起、不缓存**。
   * 解析不到真实 bot id 就返回 `undefined`——调用方据此给具名失败，不许退回本地 agent。
   */
  /** 按角色键取 DSH 运行时（默认卯兔）；解析不到就 undefined，调用方给具名失败。 */
  resolveDshRuntime: (roleKey?: string) => Promise<{ port: DshInvocationPort; botId: string } | undefined>
  /** 旧名，转发到 `resolveDshRuntime()`（默认卯兔），保留给已接的调用方。 */
  resolveDshBriefRuntime: () => Promise<{ port: DshInvocationPort; botId: string } | undefined>
  /**
   * 预置写盘 + 需要时重启：启动同步与启动子进程前共用这一处。
   * 文件变了且它正在跑 → 自动重启子进程（`[bypass-embed] preset-updated → restart`），不要求用户手动重启两遍。
   */
  syncPresets: () => PresetWriteResult
  /** 启动就把宿主拉起来（幂等）：用户不必先点开这一页。 */
  startHost: () => void
  syncModelCredential: () => void
}

export function createBypassEmbedComposition(input: {
  getMainWindow: () => BrowserWindow | null
  userDataDir: string
  isPackaged: boolean
  resourcesPath: string
  env?: Readonly<Record<string, string | undefined>>
  /** 观潮自己的模型设置：旁路的 key 只从这里取（不读别处、不落盘）。 */
  getProviderState: () => Promise<{ providers: readonly BypassEmbedProviderSummary[] }>
  revealApiKey: (providerId: string) => Promise<string | null>
  /** 观潮当前的 themeMode：旁路页靠把 `prefers-color-scheme` 对齐它来跟随深浅色。 */
  getThemeMode: () => Promise<BypassEmbedThemeMode>
  /** 设置提交后的回调：用户在观潮里切深浅色要**实时**传到旁路那一层。 */
  onSettingsCommitted: (listener: () => void) => void
  /** 观潮的网络设置（代理三档与绕过规则）：只读，传给子进程当环境变量。 */
  getNetworkSettings: () => Promise<{ proxyBypassRules: string }>
  /** 起子进程**之前**按角色表对齐 bot 名册（2026-12-14：改名没同步，宿主按旧名判成员）；异步也要等。 */
  syncAgentNames?: () => Promise<void>
}): BypassEmbedComposition {
  const config = resolveBypassEmbedConfig({
    userDataDir: input.userDataDir,
    isPackaged: input.isPackaged,
    resourcesPath: input.resourcesPath,
    ...((input as { env?: Readonly<Record<string, string | undefined>> }).env === undefined ? {} : { env: (input as { env?: Readonly<Record<string, string | undefined>> }).env })
  })

  const themeSync = createBypassEmbedThemeSync({
    getThemeMode: () => input.getThemeMode(),
    setThemeSource: (source) => {
      nativeTheme.themeSource = source
    }
  })

  const credential = createBypassEmbedCredentialSource({
    getProviderState: input.getProviderState,
    revealApiKey: input.revealApiKey
  })

  // 观潮的平台能力给 chief 用：一台 MCP 服务，清单一处装配；起停跟子进程同生共死（不点这一页就没有服务）。
  const mcp = createBypassMcpToolsProvider({
    log: (event, fields) => getPlatformLog().log('info', event.startsWith('MI_') ? event : `bypass-embed.${event}`, fields ?? {}),
    line: (line) => { getPlatformLog().log('warn', 'bypass-embed.mcp', { line }) },
    startServer: ({ tools, onEvent }) => startIntelligenceMcpServer({ tools, onEvent }),
    stopServer: () => stopIntelligenceMcpServer()
  })

  // 共用写法（构建期注入的那份）：预置智能体与「建角色」两处共用同一个来源，不在别处手抄。
  const sharedWriting = readSharedWritingBlock()
  /** 技能根只解析一次：子进程与预置写盘读同一份，避免两处各判一个"有没有"。 */
  const productSkills = productSkillsRootOf(input)
  /** 子进程的家目录：建角色与「角色键→bot id」解析读的是同一处。 */
  const dshHome = join(config.root, 'dsh-home')

  const hostSync = createHostSync({
    getNetworkSettings: () => input.getNetworkSettings(),
    resolveCredential: () => credential.resolve(),
    hostStatus: () => process.state().status,
    restartHost: () => { void process.restart() },
    onRestart: (kind) => getPlatformLog().log('info', `bypass-embed.${kind}-changed`, { restart: true })
  })

  const process = createBypassEmbedProcess({
    config,
    resolveCredential: () => hostSync.credentialAtSpawn(),
    resolveProxy: () => hostSync.proxyAtSpawn(),
    // 技能来源目录：打包后读 resourcesPath/skills/product、开发期读仓库路径；两处都没有记具名 warn，不许静默不挂
    // （2026-12-06：原来只读 cwd，装完一个技能都读不到）。
    ...productSkills,
    // 共用写法由构建期脚本从产品唯一来源渲染成文件；文件不在就返回 undefined，预置整块不写并留具名日志。
    sharedWritingBlock: sharedWriting,
    onPresetsFailure: (reason) => {
      getPlatformLog().log('warn', 'bypass-embed.presets', { reason })
    },
    startMcp: () => mcp.start(),
    stopMcp: () => mcp.stop(),
    onLog: (event, fields) => {
      getPlatformLog().log('warn', `bypass-embed.${event}`, fields ?? {})
    },
    onMcpLog: (line) => {
      getPlatformLog().log('warn', 'bypass-embed.mcp', { line })
    },
    // 子进程 ready 之后的维护：**先清产品 bot 的会话，再建角色**（顺序与「每进程一次」见那个文件头）。
    onReady: ({ url }) => {
      if (sharedWriting === undefined) return
      void runDsBotStartupOnce({
        url,
        dshHome,
        root: config.root,
        sharedWriting,
        fetchImpl: getPlatformFetch(),
        sessionExists: (botId) => sessionDirExists(dshHome, botId),
        sessionBytes: (botId) => sessionDirBytes(dshHome, botId),
        ...(productSkills.skillsRoot === undefined ? {} : { skillsRoot: productSkills.skillsRoot }),
        // 快照比对用：MCP 工具名集合。
        toolCatalog: resolveProductMcpTools().map((tool) => tool.name),
        ...(chiefAvatarOf() === undefined ? {} : { chiefAvatar: chiefAvatarOf() }),
        log: (event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}),
        warn: (event, fields) => getPlatformLog().log('warn', `bypass-embed.${event}`, fields ?? {})
      })
      // ready 也顺手点火一次（自检模块有 once 闸，重复触发只跑一次）。
      triggerSelfCheck()
      checkStaleWorkOnStartup((event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}))
      // 「自检·系统」默认藏在侧栏外（用户 2026-12-13）；已经藏着就一条请求都不发。
      void hideSelfCheckBotOnReady({ url, dshHome, fetchImpl: getPlatformFetch(), log: (event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}) })
      // 启动换段：每次应用启动切一次（用户 2026-12-13 定）；ready 会重复触发，闸在模块里。
      startNewPartOnReady({ url, dshHome, fetchImpl: getPlatformFetch(), log: (event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}) })
      // 能力项那条路已撤：ask_bot 并进产品那台 MCP 服务；这里只留一行说明工具落点。
      getPlatformLog().log('info', 'bypass-embed.ask-bot-in-macrobay-mcp', { tool: 'ask_bot' })
    },
    onStartupNoticeFailure: (reason) => {
      getPlatformLog().log('warn', 'bypass-embed.welcome-notice', { reason })
    },
    dsBotEnabled: dsBotPresetEnabled(globalThis.process.env),
    // 安装包落点在 Resources 下；开发期用仓库里 stage 出来的同一份（结构一致，只是根不同）。
    dsBotBundleRoot: input.isPackaged
      ? dsBotBundlePath(input.resourcesPath)
      : join(globalThis.process.cwd(), 'build', 'bypass-dsh', 'ds-bot', 'node_modules', 'ds-bot'),
    onDsBotVersion: (version) => {
      getPlatformLog().log('info', 'bypass-embed.ds-bot.bundle', { version })
    },
    onDsBotFailure: (reason) => {
      getPlatformLog().log('warn', 'bypass-embed.ds-bot', { reason })
    },
    sweepOrphans: () => {
      // 判据见 bypassEmbedWorkspace.isBypassOrphan：命令行 + 打开着我们的目录，两条都要中。
      for (const pid of selectBypassOrphans(listBypassCandidates(), config.root)) {
        try {
          globalThis.process.kill(pid, 'SIGTERM')
        } catch {
          /* 已经退出 */
        }
      }
    },
    deps: {
      spawn,
      kill: (pid, signal) => {
        try {
          globalThis.process.kill(pid, signal)
        } catch {
          /* 已经退出 */
        }
      },
      // 「pid + 启动时刻 + 命令」三者的唯一来源：`ps` 本身。启动时刻用 lstart 原串，逐字比较。
      readProcess: (pid) => {
        const lstart = execFileSyncText('ps', ['-p', String(pid), '-o', 'lstart='])
        const command = execFileSyncText('ps', ['-p', String(pid), '-o', 'command='])
        if (lstart === null || command === null || lstart.length === 0 || command.length === 0) return null
        return { startedAt: lstart, command }
      },
      now: () => Date.now()
    }
  })

  // 拉起前清一次回环旧票（实现与理由见 `bypassEmbedDshPort`）：16 KB 的旧票会让服务端回 431。
  const startProcess = createDshStarter({
    start: () => process.start(),
    sweep: createLoopbackCookieSweepOnce({
      clear: () => clearLoopbackCookies({ session: session.defaultSession }),
      log: (event, fields) => getPlatformLog().log('info', event, fields)
    })
  })

  /**
   * 按需拉起 DSH：要地址时才去要，起过的直接复用（`start` 幂等），**不缓存 url**——进程重启会换端口。
   */
  const ensureRunning = createDshEnsureRunning({
    start: startProcess,
    onUnavailable: (reason) => {
      getPlatformLog().log('warn', 'bypass-embed.dsh-unavailable', { reason })
    }
  })

  /**
   * 正式端口（http 传输 + 调用端口）：每次现问地址，共用同一个 `ensureRunning`。
   * 一个装配里只有这一处造端口，日报与自检不各写一份。
   */
  /** 按角色键取运行时（默认卯兔）。放在对象之前定义，旧名转发直接调它。 */
  const resolveDshRuntime = async (roleKey = 'zodiac-rabbit'): Promise<{ port: DshInvocationPort; botId: string } | undefined> => {
    const botId = resolveDshBotId({ root: config.root, dshHome, roleKey })
    if (botId === undefined) return undefined
    triggerSelfCheck()
    return { port: dshPort(), botId }
  }

  // 把「起 DSH + 拿地址」登记到平台访问口：日报与分析作者都从这里取，谁也不用 import 这个文件。
  registerBypassEmbedDshAccess({ start: startProcess, dshHome, fetchImpl: getPlatformFetch() })

  // 接线在 `bypassEmbedDshPort` 一处（含两条诊断：发送前一行、开新 part 一行）。
  const dshPort = (): DshInvocationPort => createBypassEmbedDshPort({
    resolveEndpoint: ensureDshRunning,
    fetchImpl: getPlatformFetch(),
    readAuthCookie: createSessionAuthCookieReader(session.defaultSession),
    log: (event, fields) => getPlatformLog().log('info', event, fields)
  })

  /**
   * DSH 启动自检：**首次真正用到 DSH 时触发**（不是只等 `onReady`——用户不开 AI 直连页就永远不来）。
   * `once` 闸在自检模块里是模块级的，这里再守一道只是免得重复建端口。
   */
  let selfCheckTriggered = false
  const triggerSelfCheck = (): void => {
    if (selfCheckTriggered) return
    selfCheckTriggered = true
    // 发进专用 bot「自检·系统」、每天最多一次（细节见 dshSelfCheckBot）；
    // 组合根这一行只负责点火，接线不长在这里。
    void runDailySelfCheck({
      root: config.root,
      dshHome,
      startProcess,
      fetchImpl: getPlatformFetch(),
      createPort: () => dshPort(),
      log: (level, event, fields) => getPlatformLog().log(level, event, fields ?? {})
    }).catch(() => undefined)
  }

  // 取地址（三态）+ 首次 ready 点火：实现搬进 bypassEmbedDshPort，这里只接两个口。
  const ensureDshRunning = createBypassEmbedDshEndpoint({ ensureProcess: ensureRunning, onFirstReady: triggerSelfCheck })

      // 频道 → 旁路 bot 的应答端口：ensureChild 复用同一个 process.start()（单飞）。
  // 安全闸默认关闭：受限工具集未实现（DSH 侧按会话给工具集未落），isRestrictedToolsEnforced 恒 false → 端口以 tools-unrestricted 拒绝。
  // 等适配器层落地受限工具集后，把这一行换成它的判断即可，其余不用动。
  installChannelAnswerSource({
    afterTurn: () => checkStaleWorkAfterChannelTurn((event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {})),
    ensureChild: async () => {
      // 与日报共用同一个「按需拉起」：起过的直接复用，不在这里另起一份状态机。
      const outcome = await ensureRunning()
      if (outcome.state === 'ready') return { ok: true, url: outcome.url }
      // 「还没起好」不冒充「起不来」：前者隔几秒再试就好，后者才是进程级故障。
      return { ok: false, detail: outcome.state === 'not-ready' ? 'dsh-not-ready' : 'dsh-unavailable' }
    },
    fetchImpl: getPlatformFetch(),
    dshHome,
    log: (event, fields) => getPlatformLog().log('info', event, fields ?? {}),
    // 用户 2026-12-06 拍 A：明知工具限不住（Host 级注册，preset 限不住）也接受——这是决定不是证据；边界是频道准入 + 工作目录隔离。
    restrictedTools: 'accepted-without-restriction'
  })

  let host: ReturnType<typeof createBypassEmbedHost> | null = null
  const hostFor = (): ReturnType<typeof createBypassEmbedHost> | null => {
    if (host !== null) return host
    const window = input.getMainWindow()
    if (window === null) return null
    // 宿主必须带 log：2026-12-07 白屏排障时 `bypass-embed.load` 一行都没有，
    // 不是「没加载」，是**这里根本没把 log 接给宿主**——白屏又变成没证据。
    host = createBypassEmbedHost({
      window,
      process,
      log: (event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, { ...(fields ?? {}) }),
      captureDir: config.root,
      // 计数器：开发期默认开、打包版默认关（12-13 量那块视图空闲 33.6% 是谁在转；撤法在模块头注）
      perfProbe: perfProbeEnabled(globalThis.process.env, input.isPackaged),
      modelReady: async () => (await credential.resolve()).ok
    })
    return host
  }

  /**
   * 预置写盘（唯一入口）：启动同步与子进程启动前都走它；文件变了且它正在跑时自动重启一次。
   */
  const syncPresets = createPresetSync({
    ensure: () => (sharedWriting === undefined
      ? 'skipped: shared-writing-missing'
      : ensureAgentPresets({ dshHome, sharedWritingBlock: sharedWriting, ...(productSkills.skillsRoot === undefined ? {} : { skillsRoot: productSkills.skillsRoot }) })),
    isRunning: () => ['ready', 'starting'].includes(process.state().status),
    restart: () => { void process.restart() },
    log: (event, fields) => { getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}) }
  })
  return {
    /**
     * 按角色键取运行时：同一个 `ensureRunning`（不缓存地址）、同一份角色解析。
     * 解析不到 bot id 就返回 `undefined`，调用方据此给具名失败——**不许退回本地 agent**。
     *
     * 2026-12-06 泛化：默认仍是卯兔（日报那条不变），传 `zodiac-rooster` 就是酉鸡（定时盘口）。
     */
    resolveDshRuntime,
    // 旧名转发：日报那边已接的是这个，别改调用点。
    resolveDshBriefRuntime: async () => resolveDshRuntime(),
    syncPresets,
    syncModelCredential: () => { void hostSync.syncCredential() },
    // 名册先写完、再拉子进程（2026-12-14 真机：子进程先起、读到旧名册，新名被判「不在宿主里」）。
    startHost: () => { startHostAfterPresetSync({ syncPresets, ...(input.syncAgentNames === undefined ? {} : { syncNames: input.syncAgentNames }), start: () => { void process.start() }, log: (event, fields) => { getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}) } }) },
    register: (ipcMain) => {
      void themeSync.sync()
      input.onSettingsCommitted(() => {
        void themeSync.sync()
        void hostSync.syncProxy()
      })
      // 群任务运行时的共享 bootstrap（2026-12-13 从自测 runner 抽出：它属于群任务，不属于自测）
      bootstrapGroupTaskRooms({ ensureRunning, fetchImpl: getPlatformFetch() })
      registerBypassEmbedIpc(ipcMain, { getMainWindow: input.getMainWindow, getHost: hostFor })
      registerBypassRosterIpc(ipcMain, createBypassRosterIpcApi({
        dshHome,
        root: config.root,
        sharedWriting,
        chiefAvatar: chiefAvatarOf,
        ensureUrl: async () => {
          const outcome = await ensureRunning()
          return outcome.state === 'ready' ? outcome.url : null
        }
      }))
    },
    dispose: () => {
      host?.dispose()
      host = null
      process.dispose()
    }
  }
}

/** `ps` 的同步读法：失败一律 null（进程不在就是 null，不是抛错）。 */
function execFileSyncText(file: string, args: readonly string[]): string | null {
  try {
    return execFileSync(file, [...args], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

type BypassEmbedCompositionDeps = {
  getMainWindow: () => BrowserWindow | null
  userDataDir: string
  isPackaged: boolean
  resourcesPath: string
  getProviderState: () => Promise<{ providers: readonly BypassEmbedProviderSummary[] }>
  revealApiKey: (providerId: string) => Promise<string | null>
  getThemeMode: () => Promise<BypassEmbedThemeMode>
  onSettingsCommitted: (listener: () => void) => void
  getNetworkSettings: () => Promise<{ proxyBypassRules: string }>
  /** 读者设置时区（改名标签用它，与界面同一口径）。 */
  getTimeZone: () => string
  /** 起子进程前按角色表对齐 bot 名册（2026-12-14：改名没同步，宿主按旧名判成员）。 */
  syncAgentNames?: () => Promise<void>
}

let compositionInstance: BypassEmbedComposition | null = null
let compositionDeps: BypassEmbedCompositionDeps | null = null

/**
 * 单例的装配口：`app.ts` 只调一次 configure，之后 register / dispose 都从这里取。
 *
 * 为什么要这层：`app.getPath('userData')` 是**构造期不能读**的那类调用（时机语义），所以路径由
 * 调用方在 app ready 之后传进来；而 `app.ts` 又受体积门禁约束，装配细节不该堆在入口文件里。
 */

export function configureBypassEmbedComposition(deps: BypassEmbedCompositionDeps): void {
  compositionDeps = deps
  // 启动即写（幂等）：用户不打开嵌入页也要更新人设与技能目录（用户 2026-12-09）。
  syncBypassEmbedPresetsOnStartup()
  // 启动即拉起宿主（幂等）：子进程掉了不该等用户来点。**但不抢首帧**：2026-12-13 量测里
  // 「起子进程 → MCP 握手完成」15.47 秒整段压在 window-created→renderer-loaded(29.56s) 中间，
  // 而首帧之前没有任何东西需要它。等首帧 + 2 秒再起，超时也照起（细节与判据见那个文件）。
  startBypassEmbedHostAfterFirstFrame({
    start: () => { getBypassEmbedComposition().startHost() },
    getMainWindow: deps.getMainWindow,
    log: (event, fields) => { getPlatformLog().log(event === 'start-deferred-failed' ? 'warn' : 'info', `bypass-embed.${event}`, fields ?? {}) }
  })
}

/**
 * 应用启动就写一次预置，**不等用户打开嵌入页**。没在跑只写盘；已经跑着就交给
 * composition 的 `syncPresets()` 判断要不要重启（判定都住在 presetSync 模块里）。
 */
export function syncBypassEmbedPresetsOnStartup(): void {
  if (compositionDeps === null) return
  if (compositionInstance !== null) { compositionInstance.syncPresets(); return }
  startupPresetSync(compositionDeps)
}

export function getBypassEmbedComposition(): BypassEmbedComposition {
  if (compositionInstance !== null) return compositionInstance
  if (compositionDeps === null) throw new Error('bypass-embed-composition-not-configured')
  compositionInstance = createBypassEmbedComposition(compositionDeps)
  return compositionInstance
}

/** 用 `ps` + `lsof` 取「命令行像它、且打开着我们根下文件」的候选；取不到就返回空（不误杀）。 */
function listBypassCandidates(): BypassProcessSnapshot[] {
  let listing: string
  try {
    listing = execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' })
  } catch {
    return []
  }
  return listing
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('cli.js') && line.includes('--profile web'))
    .flatMap((line) => {
      const pid = Number(line.split(/\s+/)[0])
      if (!Number.isInteger(pid) || pid <= 0) return []
      let open = ''
      try {
        open = execFileSync('lsof', ['-p', String(pid), '-Fn'], { encoding: 'utf8' })
      } catch {
        return []
      }
      const openPaths = open.split('\n').filter((entry) => entry.startsWith('n')).map((entry) => entry.slice(1))
      return [{ pid, command: line, openPaths }]
    })
}

/**
 * 角色键 → 真实 bot id（`session-…`）。**每次现读**，不用启动时那份快照：
 * 自检与建角色是并发跑起来的，映射表的补齐（`bypass.roster.map-healed`）可能还没写回。
 *
 * 两级：先查 roster map（按 id 认人，改名不影响）；查不到再按 preset 的名片名在现有 bot 里找
 * ——覆盖「映射还没写回 / 用户手改过名字」的早期状态。都找不到就返回 `undefined`，
 * 自检会落 `dsh-bot-id-unresolved`，而不是拿角色键去打一个必然 404 的请求。
 */
function resolveDshBotId(input: { root: string; dshHome: string; roleKey: string }): string | undefined {
  const mapped = readRosterMap(input.root)[input.roleKey]
  if (mapped !== undefined && mapped.length > 0) return mapped
  const name = BYPASS_PRESETS.find((preset) => preset.id === input.roleKey)?.name
  if (name === undefined) return undefined
  return readBotsForRoster(input.dshHome).find((bot) => bot.name === name)?.id
}
