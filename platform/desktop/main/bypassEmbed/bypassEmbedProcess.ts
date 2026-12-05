import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { applyProxyEnvironment, type BypassProxyDecision } from './bypassEmbedProxy'
import { ensureAgentPresets } from './bypassEmbedPresets'
import { ensureMcpClientConfig } from './bypassEmbedMcp'
import { ensureStartupNoticeAcknowledged } from './bypassEmbedStartupNotice'
import { ensureDsBotPresets } from './bypassEmbedDsBot'
import { presentSections, readPatchText } from './bypassPatchWriter'
import { createProcessRecordStore } from './bypassEmbedProcessRecord'
import { ensureWorkspaceSeed } from './bypassEmbedWorkspaceSeed'
import { installDsBotBundle, readPackageVersion } from './bypassEmbedDsBotInstall'
import { ensureDsBotBundleEntry } from './bypassEmbedDsBot'
import {
  BYPASS_WORKSPACE_TITLE,
  ensureDefaultWorkspaceTitle,
  ensureProfileWorkspaceDirectory
} from './bypassEmbedWorkspace'
import {
  BYPASS_EMBED_APP_ARGS,
  assertIsolatedHome,
  bypassEmbedHomes,
  preconditionFailure,
  type BypassEmbedConfig
} from './bypassEmbedConfig'

/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 「旁路进程」的生命周期只有这一处：懒启动（第一次 attach 才起）、单实例、退出时收、崩了给具名原因。
 * 设计稿 §2.1 的四条硬约束在这里落地：
 *  - `--port 0` 由系统分配，**地址只从 stdout 解析**（不写死、不扫端口）；
 *  - `HOME` / `DSH_HOME` 必须在旁路根下（启动前断言，绝不碰 `~/.dsh`）；
 *  - token 只放在 `state().url` 里，**不进日志、不进库、不写文件**（进程记录里只留 pid 与启动时间）；
 *  - 退出时杀子进程；下次启动按「pid + 启动时间 + 命令」三者全同才清理残留（三者缺一就不是我们的进程）。
 */

export type BypassEmbedState =
  | { status: 'idle' }
  | { status: 'starting' }
  | { status: 'ready'; url: string; port: number }
  | { status: 'failed'; reason: string }

export type BypassEmbedProcessDeps = {
  /** 测试注入；生产就是 `child_process.spawn`。 */
  spawn: typeof nodeSpawn
  /** 读一个 pid 的「命令 + 启动时刻」；进程不在时返回 null。 */
  readProcess: (pid: number) => { command: string; startedAt: string } | null
  kill: (pid: number, signal: NodeJS.Signals) => void
  now: () => number
}

/** 它打印地址的那一行：`dsh web: http://127.0.0.1:<port>/?token=…`。 */
const ADDRESS_LINE = /dsh web:\s+(https?:\/\/\S+)/

export type BypassEmbedProcess = {
  state: () => BypassEmbedState
  /** 幂等：已 ready 直接返回；正在起就等同一个 promise；失败后要 retry 得显式 `restart()`。 */
  start: () => Promise<BypassEmbedState>
  restart: () => Promise<BypassEmbedState>
  stop: () => Promise<void>
  /** 退出路径用：不等日志、不写记录，尽力杀掉。 */
  dispose: () => void
}

export function createBypassEmbedProcess(input: {
  config: BypassEmbedConfig
  deps: BypassEmbedProcessDeps
  /** 杀子进程后的强杀等待；测试里可以调小。 */
  killGraceMs?: number
  /** 状态变化通知：视图宿主据此在「起好之后又崩了」时把视图摘掉，让失败说明露出来。 */
  onStateChange?: (state: BypassEmbedState) => void
  /**
   * 模型凭据来源。返回 null ⇒ **不起子进程**，直接报 `model-credential-missing`。
   * 这条顺序是刻意的：先拿不到凭据就不启动，才可能做到「永远不弹出它的登录页」。
   */
  resolveCredential?: () => Promise<
    | { ok: true; env: Readonly<Record<string, string>> }
    | { ok: false; snapshot: unknown }
  >
  /** 改名失败时的唯一出口：调用方留一条具名日志（页面不为一个名字打扰用户）。 */
  onWorkspaceTitleFailure?: (reason: string) => void
  /** 起进程前扫一遍孤儿（命令行是 --profile web 且打开着我们私有根的进程）。 */
  sweepOrphans?: () => void
  /** 观潮 skills 目录：存在就把四个角色的技能挂进各自 preset；不存在就不挂（不写指向不存在目录的 row）。 */
  skillsRoot?: string | undefined
  /**
   * 共用写法的渲染结果（唯一来源在 products 的 analystSharedWriting.ts，由调用方注入）。
   * 拿不到就不写预置：宁可花名册空着，也不写一个少了共用写法的 chief。
   */
  sharedWritingBlock?: string | undefined
  /** 预置智能体失败时的唯一出口（留具名日志；页面不为它起不来）。 */
  onPresetsFailure?: (reason: string) => void
  /**
   * 观潮当前生效的代理决策（唯一来源：`resolveActiveProxy`，它问 Chromium）。
   * 返回 null（解析不出来）⇒ **不启动**：裸连会把「代理没配」伪装成「网站坏了」。
   */
  resolveProxy?: () => Promise<{ decision: BypassProxyDecision; bypassRules: string } | null>
  /**
   * 起子进程前把观潮的 MCP 端点准备好（懒启动：装配点此时才真正起服务、取工具清单）。
   * 返回 null（没有工具、或服务起不来）⇒ **不写配置、照常起子进程**：chief 没有工具，
   * 但旁路页面必须照常可用——这一层不许把「工具没了」升级成「页面打不开」。
   */
  startMcp?: () => Promise<{ url: string; token: string } | null>
  /** 退出时收掉 MCP 服务（与子进程同生共死：服务留在那里只会白占端口）。 */
  stopMcp?: () => Promise<void>
  /**
   * 具名日志出口（**不含令牌**）：每一次状态变化、每一次启动异常都要有一条。
   * 2026-12-05 缺陷：拿到 non-ready 时主进程一行日志都不打，用户只看到「读取失败」。
   */
  onLog?: (event: string, fields?: Record<string, unknown>) => void
  /** MCP 相关的具名日志出口（**不含令牌**）。 */
  onMcpLog?: (line: string) => void
  /** 首启说明预置失败时的唯一出口：留具名日志，页面不为它起不来（最坏 = 首启弹一次说明）。 */
  onStartupNoticeFailure?: (reason: string) => void
  /**
   * 团队形态（ds-bot）出厂预置开关。**默认关**：不开就与今天逐字相同。
   * 打开后由 `ensureDsBotPresets` 写出厂策略行与花名册（见 bypassEmbedDsBot 的注释）。
   */
  dsBotEnabled?: boolean
  /** 团队形态预置失败时的唯一出口（具名日志；页面不为它起不来）。 */
  onDsBotFailure?: (reason: string) => void
  /**
   * 安装包里那份 ds-bot 的包目录（打包后是 `<resources>/bypass-dsh/ds-bot/node_modules/ds-bot`，
   * 开发期通常不存在）。只在开关打开时用；不存在就具名失败，不写任何东西。
   */
  dsBotBundleRoot?: string
  /** 包内 ds-bot 的版本（用于日志与「包新 profile 旧」的对账）。 */
  onDsBotVersion?: (version: string) => void
}): BypassEmbedProcess {
  const { config, deps } = input
  const killGraceMs = input.killGraceMs ?? 2_000
  const recordPath = join(config.root, 'process.json')

  let state: BypassEmbedState = { status: 'idle' }
  let child: ChildProcess | null = null
  /**
   * **单飞**：一次启动只允许一条在途 promise。
   *
   * 2026-12-04 真机事故：一次打开出现**两个** DSH 子进程（ppid 都是观潮主进程、同秒启动，
   * 而 process.json 只记了其中一个）。根因不是「旧进程没杀干净」，是这里原来按 `state` 判在途：
   * `state` 要等凭据/代理那几个 `await` 之后才变 `starting`，于是同一时刻两个调用都看到 `idle`、
   * 各起一份。dev 下 React StrictMode 把挂载跑两遍，正好发出两次 attach —— 两份就都起来了。
   * 现在按 promise 本身判：并发的第二个调用直接复用第一个。
   */
  let inFlight: Promise<BypassEmbedState> | null = null
  let stdoutTail = ''

  const setState = (next: BypassEmbedState): BypassEmbedState => {
    input.onLog?.('bypass.state', {
      status: next.status,
      ...(next.status === 'failed' ? { reason: next.reason } : {}),
      ...(next.status === 'ready' ? { port: next.port } : {})
    })
    state = next
    input.onStateChange?.(next)
    return next
  }

  const record = createProcessRecordStore({ recordPath, root: config.root })
  const removeRecordQuietly = (): void => record.remove()
  const cleanupStale = (): void => record.cleanupStale((pid: number) => deps.readProcess(pid), deps.kill)
  const writeRecord = (pid: number): void => {
    const actual = deps.readProcess(pid)
    // 命令取 ps 里的真实值（launcher 会 exec 成 Electron）：拿 launcher 路径去比永远不中。
    if (actual === null) return
    record.write({ pid, startedAt: actual.startedAt, command: actual.command })
  }

  const killChild = (): void => {
    const current = child
    child = null
    if (current === null || current.pid === undefined) return
    const pid = current.pid
    try {
      deps.kill(pid, 'SIGTERM')
    } catch {
      return
    }
    const timer = setTimeout(() => {
      try {
        deps.kill(pid, 'SIGKILL')
      } catch {
        /* 已经退出 */
      }
    }, killGraceMs)
    // 让定时器不拖住进程退出：Electron 主进程里 unref 仍然有效。
    timer.unref?.()
    current.once('exit', () => clearTimeout(timer))
  }

  const fail = (reason: string): BypassEmbedState => {
    killChild()
    removeRecordQuietly()
    return setState({ status: 'failed', reason })
  }

  /** 收 MCP：失败只记日志——退出路径不许因为一个端口没关掉就卡住。 */
  const releaseMcp = (): void => {
    if (input.stopMcp === undefined) return
    void input.stopMcp().catch((error: unknown) => {
      input.onMcpLog?.(`mcp-stop-failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const startOnce = async (): Promise<BypassEmbedState> => {
    // 先把凭据要到手：拿不到就根本不启动，界面显示我们自己的话。
    let credentialEnv: Readonly<Record<string, string>> = {}
    if (input.resolveCredential !== undefined) {
      // vault 可能刚好在解锁（几百毫秒级）：给它两三次机会，界面这段时间仍是「正在准备」。
      // 持久失败再判死，并把**当时看到的供应商清单**记进日志（2026-12-05：只记 reason 查不动）。
      let resolved = await input.resolveCredential()
      for (const waitMs of [300, 900]) {
        if (resolved.ok) break
        await new Promise((resolve) => setTimeout(resolve, waitMs))
        resolved = await input.resolveCredential()
      }
      if (!resolved.ok) {
        input.onLog?.('bypass.credential', { snapshot: resolved.snapshot })
        return fail('model-credential-missing')
      }
      credentialEnv = resolved.env
    }
    const precondition = preconditionFailure(config.launch)
    if (precondition !== null) return fail(precondition)
    cleanupStale()

    const homes = bypassEmbedHomes(config.root)
    try {
      assertIsolatedHome(config.root, homes)
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'bypass-embed-home-invalid')
    }
    try {
      mkdirSync(homes.home, { recursive: true })
      mkdirSync(homes.dshHome, { recursive: true })
    } catch (error) {
      // 目录建不出来（只读盘、路径被占成文件）：给具名失败，别让异常从 start() 里冲出去。
      return fail(`home-unwritable: ${error instanceof Error ? error.message : String(error)}`)
    }

    // 先扫孤儿：观潮被强退时子进程会留着（ppid=1），只按记录里的 pid 清会漏。
    input.sweepOrphans?.()
    // 代理：它自己会裸连（web_fetch 走它自己的网络栈），必须把观潮这一档如实传下去。
    let proxyInput: { decision: BypassProxyDecision; bypassRules: string } | null = { decision: { kind: 'direct' }, bypassRules: '' }
    if (input.resolveProxy !== undefined) {
      const resolved = await input.resolveProxy()
      if (resolved === null) return fail('proxy-unresolvable')
      proxyInput = resolved
    }
    // 两件「预置它的数据」，都必须在它没起来之前做（避免和它的写入抢）：
    //  1) 默认工作区目录 → 它自己的 profile 覆盖层；
    //  2) 默认工作区标题 → 直接改它的 JSON 存档（幂等，已是目标名就不写）。
    mkdirSync(config.workspaceDirectory, { recursive: true })
    const profileResult = ensureProfileWorkspaceDirectory({
      dshHome: join(config.root, 'dsh-home'),
      documentsDirectory: config.workspaceDirectory
    })
    if (typeof profileResult === 'string' && profileResult.startsWith('failed:')) {
      return fail(`profile-patch-unwritable: ${profileResult.slice('failed:'.length).trim()}`)
    }
    const presetsResult =
      input.sharedWritingBlock === undefined
        ? ('skipped: shared-writing-missing' as const)
        : ensureAgentPresets({
            dshHome: join(config.root, 'dsh-home'),
            sharedWritingBlock: input.sharedWritingBlock,
            ...(input.skillsRoot === undefined ? {} : { skillsRoot: input.skillsRoot })
          })
    if (typeof presetsResult === 'string' && presetsResult.startsWith('failed:')) {
      input.onPresetsFailure?.(presetsResult)
    }
    // 首启那一刻「名字对不对」：存档还不存在时先种一份（存在就一个字节不写），
    // 否则它第一次会建成自动名 default-workspace，只有第二次启动才被下面那步改过来。
    const seedResult = ensureWorkspaceSeed({
      dshHome: join(config.root, 'dsh-home'),
      workspaceDirectory: config.workspaceDirectory,
      title: BYPASS_WORKSPACE_TITLE
    })
    if (typeof seedResult === 'string' && seedResult.startsWith('failed:')) {
      input.onWorkspaceTitleFailure?.(seedResult)
    }
    const titleResult = ensureDefaultWorkspaceTitle({ dshHome: join(config.root, 'dsh-home') })
    if (typeof titleResult === 'string' && titleResult.startsWith('failed:')) {
      // 说明里的接口：失败不许静默——日志留具名原因（页面不为一个名字打扰用户）。
      input.onWorkspaceTitleFailure?.(titleResult)
    }

    // 它自己的「预览版说明」：把「已看过」预置进覆盖层，首启不弹（机制与边界见 bypassEmbedStartupNotice）。
    const noticeResult = ensureStartupNoticeAcknowledged({ dshHome: join(config.root, 'dsh-home') })
    if (typeof noticeResult === 'string' && noticeResult.startsWith('failed:')) {
      input.onStartupNoticeFailure?.(noticeResult)
    }

    // 团队形态（ds-bot）：默认关；关着时这一步什么都不写，dump-config 与今天逐字相同。
    if (input.dsBotEnabled === true) {
      // 先接 bundle 再写出厂配置：配置行指向的是「这份包」，包没接上写配置没有意义。
      const install = installDsBotBundle({
        profileDir: join(config.root, 'dsh-home', 'profiles', 'web'),
        packageDir: input.dsBotBundleRoot ?? '',
        enabled: true
      })
      const bundleVersion = input.dsBotBundleRoot === undefined ? null : readPackageVersion(input.dsBotBundleRoot)
      if (typeof install === 'string' && install.startsWith('failed:')) {
        input.onDsBotFailure?.(`bundle ${install.slice('failed:'.length).trim()}`)
      } else {
        // 清单里声明这个 bundle（版本取包里那份，不写死）：DSH 按 profile 的 bundles 列表装载。
        const entryResult = ensureDsBotBundleEntry({
          profileDir: join(config.root, 'dsh-home', 'profiles', 'web'),
          enabled: true,
          packagePresent: install === 'installed' || install === 'already',
          ...(bundleVersion === null ? {} : { version: bundleVersion })
        })
        if (typeof entryResult === 'string' && entryResult.startsWith('failed:')) {
          input.onDsBotFailure?.(`bundle-entry ${entryResult.slice('failed:'.length).trim()}`)
        }
      }
    }
    const dsBotResult = ensureDsBotPresets({
      dshHome: join(config.root, 'dsh-home'),
      enabled: input.dsBotEnabled === true
    })
    if (typeof dsBotResult === 'string' && dsBotResult.startsWith('failed:')) {
      input.onDsBotFailure?.(dsBotResult)
    }
    // 版本判据：包新、profile 旧必须报出来（就地引用下物理上只可能有一份，这条是防退化的守卫）。
    if (input.dsBotEnabled === true && input.dsBotBundleRoot !== undefined) {
      const bundled = readPackageVersion(input.dsBotBundleRoot)
      if (bundled !== null) input.onDsBotVersion?.(bundled)
    }

    // MCP：先起服务、再把端点写进它的配置，最后才 spawn——顺序不能反，否则它读配置时端口还没定。
    // 任何一步失败都只留具名日志：工具没有就没有，页面照常起来。
    if (input.startMcp !== undefined) {
      let endpoint: { url: string; token: string } | null = null
      try {
        endpoint = await input.startMcp()
      } catch (error) {
        input.onMcpLog?.(`mcp-server-failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (endpoint === null) {
        input.onMcpLog?.('mcp-server-unavailable')
      } else {
        const result = ensureMcpClientConfig({
          dshHome: join(config.root, 'dsh-home'),
          url: endpoint.url,
          token: endpoint.token
        })
        if (typeof result === 'string' && result.startsWith('failed:')) {
          input.onMcpLog?.(`mcp-config-failed: ${result.slice('failed:'.length).trim()}`)
        } else if (result === 'written') {
          input.onMcpLog?.(`mcp-config-written port=${new URL(endpoint.url).port}`)
        }
      }
    }

    // 「本该有哪几段」不靠人记：每次启动把实际存在的段记进日志，缺一段当场看得见。
    input.onLog?.('bypass.patch', {
      sections: presentSections(readPatchText(join(config.root, 'dsh-home'))).join(',')
    })

    setState({ status: 'starting' })
    stdoutTail = ''

    return await new Promise<BypassEmbedState>((resolve) => {
      let settled = false
      const settle = (next: BypassEmbedState): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(next)
      }

      const env: NodeJS.ProcessEnv = { ...process.env, HOME: homes.home, DSH_HOME: homes.dshHome, ...credentialEnv }
      if (proxyInput !== null) applyProxyEnvironment(env, proxyInput)
      // 这两个是「父进程是谁」的痕迹：漏进去会让它以为自己在观潮的 Electron 里跑。
      delete env.ELECTRON_RUN_AS_NODE
      delete env.NODE_OPTIONS

      let spawned: ChildProcess
      try {
        spawned = deps.spawn(
          config.launch.command,
          [...config.launch.argsPrefix, ...BYPASS_EMBED_APP_ARGS],
          {
            env,
            cwd: config.root,
            stdio: ['ignore', 'pipe', 'pipe']
          }
        )
      } catch (error) {
        settle(fail(`spawn-failed: ${error instanceof Error ? error.message : String(error)}`))
        return
      }
      child = spawned

      const timer = setTimeout(() => settle(fail(`start-timeout: ${config.startTimeoutMs}ms 内没有打印地址`)), config.startTimeoutMs)

      const consume = (chunk: Buffer): void => {
        stdoutTail = `${stdoutTail}${chunk.toString('utf8')}`
        const match = ADDRESS_LINE.exec(stdoutTail)
        if (match === null) {
          // 只留尾巴，避免长期运行把整段 stdout 攒在内存里。
          if (stdoutTail.length > 4_096) stdoutTail = stdoutTail.slice(-1_024)
          return
        }
        const url = match[1] as string
        const port = Number(new URL(url).port)
        if (!Number.isInteger(port) || port <= 0) {
          settle(fail('address-unparsable'))
          return
        }
        // 记录写在 ready 之后：这时它已经 exec 成最终的 Electron 命令行，残留比对才比得上。
        if (spawned.pid !== undefined) writeRecord(spawned.pid)
        settle(setState({ status: 'ready', url, port }))
      }

      spawned.stdout?.on('data', (chunk: Buffer) => consume(chunk))
      spawned.stderr?.on('data', (chunk: Buffer) => consume(chunk))
      spawned.on('error', (error: Error) => settle(fail(`spawn-failed: ${error.message}`)))
      spawned.on('exit', (code, signal) => {
        // 已经 ready 之后再退出：视图里那一块变成「不可用 + 原因」，不是白屏。
        child = null
        const reason = `process-exited: ${signal ?? code ?? 'unknown'}`
        settle(fail(reason))
      })
    })
  }

  const beginStart = (): Promise<BypassEmbedState> => {
    if (inFlight !== null) return inFlight
    // 结构性保险：任何路径都不允许「旧的还活着又起一个新的」——那正是真机上
    // 「一个打开两个进程、process.json 只记得住后一个」的形状。
    if (child !== null) killChild()
    inFlight = startOnce().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      const stack = error instanceof Error ? (error.stack ?? '').split('\n').slice(1, 5).join(' | ') : ''
      input.onLog?.('bypass.start-threw', { message, stack })
      return fail('start-threw')
    }).finally(() => {
      // 失败也要清掉：否则一次失败就把重试路径永久堵死。
      inFlight = null
    })
    return inFlight
  }

  const restartOnce = (): Promise<BypassEmbedState> => {
    killChild()
    removeRecordQuietly()
    state = { status: 'idle' }
    return beginStart()
  }

  return {
    state: () => state,
    start: () => {
      if (state.status === 'ready') return Promise.resolve(state)
      return beginStart()
    },
    restart: () => {
      // 有启动在途就等它落定再重启：两路同时动子进程会又造出「一个打开两个进程」。
      if (inFlight !== null) {
        return inFlight.then(
          () => restartOnce(),
          () => restartOnce()
        )
      }
      return restartOnce()
    },
    stop: async () => {
      const current = child
      killChild()
      removeRecordQuietly()
      releaseMcp()
      state = current === null ? { status: 'idle' } : { status: 'idle' }
      if (current === null) return
      await new Promise<void>((resolve) => {
        if (current.exitCode !== null || current.signalCode !== null) {
          resolve()
          return
        }
        current.once('exit', () => resolve())
        const timer = setTimeout(resolve, killGraceMs)
        timer.unref?.()
      })
    },
    dispose: () => {
      killChild()
      removeRecordQuietly()
      releaseMcp()
      state = { status: 'idle' }
    }
  }
}
