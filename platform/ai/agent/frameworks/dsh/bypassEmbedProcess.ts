import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

import type { BypassProxyDecision } from './bypassEmbedProxy'
import { resolveChildExit } from './bypassEmbedChildExit'
import { appendStdoutTail, parseAddressLine } from './bypassEmbedAddressLine'
import { terminateChild } from './bypassEmbedChildKill'
import { createProcessRecordStore } from './bypassEmbedProcessRecord'
import { prepareBypassEmbedStart } from '../../../../desktop/main/bypassEmbed/bypassEmbedStartPreparation'
import { decideStartTimeoutVerdict, lateStartDeadline } from '../../../../desktop/main/bypassEmbed/bypassEmbedStartTimeout'
import {
  BYPASS_EMBED_APP_ARGS,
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
  /** 子进程意外退出后自动拉起前的等待；测试里可以调小。默认 5 秒（与 `decideChildExit` 一致）。 */
  autostartDelayMs?: number
  /** 状态变化通知：视图宿主据此在「起好之后又崩了」时把视图摘掉，让失败说明露出来。 */
  onStateChange?: (state: BypassEmbedState) => void
  /**
   * 模型凭据来源。拿不到不拦启动：宿主先起来，模型调用缺 Key 由页面自己说明；
   * 只在日志里留下当时的供应商清单（`bypass.credential`）。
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
  /**
   * 子进程 ready 之后的钩子（不阻塞页面）：用来走 ds-bot 自己的创建路径把角色建回来。
   * 实现里任何失败都只留日志，绝不影响页面可用。
   */
  onReady?: (info: { url: string; port: number }) => void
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
  const autostartDelayMs = input.autostartDelayMs ?? 5_000
  const recordPath = join(config.root, 'process.json')

  let state: BypassEmbedState = { status: 'idle' }
  let child: ChildProcess | null = null
  /**
   * 正在起（或已就绪）的那一代子进程。**按代号**记账，不按句柄：
   *
   * 2026-12-16 真机——超时判定先 `killChild()`（句柄置空），那一代的退出事件随后才到，于是被当成
   * 「上一代迟到的退出」放过；可它其实是我们自己这一代死了，没有任何人接管。代号只回答一件事：
   * 这条事件/这段 stdout 属于现在这一代吗。
   */
  let attemptSeq = 0
  let currentAttempt: LiveAttempt | null = null
  /**
   * 「我们自己杀的」按**那个子进程自己**记，不能是一个共享布尔量。
   *
   * 2026-12-09 真机：restart 先杀旧的、紧接着 spawn 新的；旧进程的 `exit` 事件要 1–2 毫秒后才到，
   * 那一刻共享标记已被新一代重置成 false，于是上一代的退出被记成「自己崩了」（`intentional:false`），
   * 它的处理器还把 `child` 清成 null、把状态改写成 `failed` —— 新一代刚起来就被判死，
   * 自动拉起再起一份，两个实例同时活着。按进程对象记账，退出事件只解释它自己。
   */
  const intentionallyKilled = new WeakSet<ChildProcess>()
  let autostartAttempts = 0 // 本次会话已自动拉起几次（不是退出次数）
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

  /** 这一代子进程的账：代号、句柄、以及「它落定成什么」的等待。 */
  type LiveAttempt = {
    id: number
    child: ChildProcess
    /** ready / 死掉 / 判超时时落定；「同一代还在起」的调用方靠它复用，不再另起一份。 */
    outcome: Promise<BypassEmbedState>
    resolveOutcome: (state: BypassEmbedState) => void
  }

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
    // 主动收掉的那一代到此为止：它迟到的 stdout / 退出事件都只解释它自己。
    currentAttempt = null
    terminateChild({
      child: current,
      kill: deps.kill,
      graceMs: killGraceMs,
      markIntentional: (target) => intentionallyKilled.add(target)
    })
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
    // 起进程之前的全部预置（凭据 / HOME / 代理 / profile / MCP）抽在 `bypassEmbedStartPreparation`：
    // 这里只管状态机。它返回具名原因时落 failed，不在这里重写一套判据。
    const prepared = await prepareBypassEmbedStart({
      config,
      cleanupStale,
      ...(input.resolveCredential === undefined ? {} : { resolveCredential: input.resolveCredential }),
      ...(input.sweepOrphans === undefined ? {} : { sweepOrphans: input.sweepOrphans }),
      ...(input.resolveProxy === undefined ? {} : { resolveProxy: input.resolveProxy }),
      ...(input.skillsRoot === undefined ? {} : { skillsRoot: input.skillsRoot }),
      ...(input.sharedWritingBlock === undefined ? {} : { sharedWritingBlock: input.sharedWritingBlock }),
      ...(input.startMcp === undefined ? {} : { startMcp: input.startMcp }),
      ...(input.dsBotEnabled === undefined ? {} : { dsBotEnabled: input.dsBotEnabled }),
      ...(input.dsBotBundleRoot === undefined ? {} : { dsBotBundleRoot: input.dsBotBundleRoot }),
      ...(input.onLog === undefined ? {} : { onLog: input.onLog }),
      ...(input.onMcpLog === undefined ? {} : { onMcpLog: input.onMcpLog }),
      ...(input.onPresetsFailure === undefined ? {} : { onPresetsFailure: input.onPresetsFailure }),
      ...(input.onWorkspaceTitleFailure === undefined ? {} : { onWorkspaceTitleFailure: input.onWorkspaceTitleFailure }),
      ...(input.onStartupNoticeFailure === undefined ? {} : { onStartupNoticeFailure: input.onStartupNoticeFailure }),
      ...(input.onDsBotFailure === undefined ? {} : { onDsBotFailure: input.onDsBotFailure }),
      ...(input.onDsBotVersion === undefined ? {} : { onDsBotVersion: input.onDsBotVersion })
    })
    if (!prepared.ok) return fail(prepared.reason)

    setState({ status: 'starting' })
    stdoutTail = ''

    return await new Promise<BypassEmbedState>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const settle = (next: BypassEmbedState): void => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        resolve(next)
      }

      let spawned: ChildProcess
      try {
        spawned = deps.spawn(
          config.launch.command,
          [...config.launch.argsPrefix, ...BYPASS_EMBED_APP_ARGS],
          {
            env: prepared.env,
            cwd: config.root,
            stdio: ['ignore', 'pipe', 'pipe']
          }
        )
      } catch (error) {
        settle(fail(`spawn-failed: ${error instanceof Error ? error.message : String(error)}`))
        return
      }
      child = spawned
      const startedAt = deps.now()
      const attemptId = ++attemptSeq
      let resolveOutcome: (state: BypassEmbedState) => void = () => {}
      const outcome = new Promise<BypassEmbedState>((done) => { resolveOutcome = done })
      currentAttempt = { id: attemptId, child: spawned, outcome, resolveOutcome }
      /** 这一代的等待落定（ready / 死掉 / 判超时）：调用方与「还活着的等待」一起结束。 */
      const conclude = (next: BypassEmbedState): void => {
        resolveOutcome(next)
        settle(next)
      }
      /**
       * 这一代作废：先摘代号，迟到的 stdout 就再也改不了状态。
       * 顺序不能反——2026-12-16 真机就是「先杀后摘」，那行迟到地址又把状态改回 ready。
       */
      const abandonAttempt = (): void => {
        if (currentAttempt?.id === attemptId) currentAttempt = null
      }
      /**
       * 超时定时器。**迟到的定时器不算证据**：主线程被卡过，子进程可能早就打印了地址，只是
       * 我们还没读到。用 `deps.now()` 算迟到量 = 现在 − 本该触发的时刻。
       */
      const armTimeout = (dueAt: number): void => {
        timer = setTimeout(() => {
          const verdict = decideStartTimeoutVerdict({
            startedAt, dueAt, now: deps.now(), startTimeoutMs: config.startTimeoutMs
          })
          if (verdict.kind === 'late') {
            input.onLog?.('start-timeout-late', { overshootMs: verdict.overshootMs, waitedMs: verdict.waitedMs })
            // 如实把「还在起」交回调用方；子进程留着继续等地址，地址到了照样 ready。
            conclude({ status: 'starting' })
            armTimeout(lateStartDeadline(startedAt, config.startTimeoutMs))
            return
          }
          // 事件循环正常、等满整段还没地址：这一代确实没起来，收掉并自动拉起一次。
          abandonAttempt()
          conclude(fail(`start-timeout: ${config.startTimeoutMs}ms 内没有打印地址`))
          scheduleAutostart()
        }, Math.max(0, dueAt - deps.now()))
        timer.unref?.()
      }
      armTimeout(startedAt + config.startTimeoutMs)

      const consume = (chunk: Buffer): void => {
        stdoutTail = appendStdoutTail(stdoutTail, chunk.toString('utf8'))
        const address = parseAddressLine(stdoutTail)
        if (address === null) return
        // 被换掉 / 已判超时 / 已收掉的那一代：迟到的地址行只留一条日志。
        // 不许改状态、不许写进程记录、不许跑 onReady（真机上它把「已就绪」写在一个死端口上）。
        if (currentAttempt?.id !== attemptId) {
          input.onLog?.('late-address-ignored', { port: address.port })
          return
        }
        const { url, port } = address
        if (port <= 0) {
          abandonAttempt()
          conclude(fail('address-unparsable'))
          return
        }
        // 记录写在 ready 之后：这时它已经 exec 成最终的 Electron 命令行，残留比对才比得上。
        if (spawned.pid !== undefined) writeRecord(spawned.pid)
        const ready = setState({ status: 'ready', url, port })
        // ready 之后再做「建角色」这类附加动作：它失败只让花名册少几条，不许拖住页面。
        try {
          input.onReady?.({ url, port })
        } catch (error) {
          input.onLog?.('bypass.on-ready-threw', { message: error instanceof Error ? error.message : String(error) })
        }
        conclude(ready)
      }

      spawned.stdout?.on('data', (chunk: Buffer) => consume(chunk))
      spawned.stderr?.on('data', (chunk: Buffer) => consume(chunk))
      spawned.on('error', (error: Error) => {
        abandonAttempt()
        conclude(fail(`spawn-failed: ${error.message}`))
      })
      spawned.on('exit', (code, signal) => {
        // 已经 ready 之后再退出：视图里那一块变成「不可用 + 原因」，不是白屏。
        const exit = resolveChildExit({
          code,
          signal,
          startedAt,
          now: deps.now(),
          intentional: intentionallyKilled.has(spawned),
          // 按**代号**判代际，不按句柄：句柄会被 `killChild()` 先置空，那会把「我们这一代死了」
          // 误读成「上一代迟到的退出」，于是既不改状态、又不排自动拉起（2026-12-16 真机）。
          isCurrent: currentAttempt?.id === attemptId,
          attempts: autostartAttempts
        })
        input.onLog?.('child exit', exit.logFields)
        if (exit.superseded || exit.decision === null) {
          // 上一代（被 restart / 超时收掉的）迟到的退出：只落定它自己的 promise，不碰这一代。
          conclude({ status: 'failed', reason: `superseded: ${signal ?? code ?? 'unknown'}` })
          return
        }
        abandonAttempt()
        if (child === spawned) child = null
        const decision = exit.decision
        if (decision.action === 'restart') {
          scheduleAutostart()
        } else if (decision.action === 'give-up') {
          input.onLog?.('autostart-given-up', { attempts: autostartAttempts })
        }
        const reason = `process-exited: ${signal ?? code ?? 'unknown'}`
        conclude(fail(reason))
      })
    })
  }

  /** `via` 点名这次从哪条路来：2026-12-09 双起排查时只有 `starting`，看不出是页面、重试还是自动拉起。 */
  const beginStart = (via: 'start' | 'restart' | 'autostart'): Promise<BypassEmbedState> => {
    if (inFlight !== null) return inFlight
    input.onLog?.('start-requested', { via })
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
    return beginStart('restart')
  }

  /**
   * 一次自动拉起（本次会话最多一次；第二次就交给人）。
   *
   * 为什么要有：子进程死掉之后没有任何人再问 `start()`，界面就一直挂着上一次的「已就绪」。
   * 2026-12-16 真机：状态停在 ready、端口没人听，七个 DSH 调用全 `dsh-transport-error`，直到用户重启。
   */
  function scheduleAutostart(delayMs: number = autostartDelayMs): void {
    if (autostartAttempts >= 1) return
    autostartAttempts += 1
    input.onLog?.('autostart', { delayMs, attempts: autostartAttempts })
    const timer = setTimeout(() => { void beginStart('autostart') }, delayMs)
    timer.unref?.()
  }

  /** 句柄还活着 = 这个「ready」不是记忆里的。`exitCode` / `signalCode` 由 Node 在退出后写。 */
  const liveChild = (): ChildProcess | null => (
    child !== null && child.exitCode === null && child.signalCode === null ? child : null
  )

  /**
   * 同一代还在起：等它有界地落定，**不另起、也不杀**。
   *
   * 「上一秒还在起、下一秒被自己杀掉」是 2026-12-16 那条死路的另一半：超时把调用方放回去之后，
   * 下一次 `start()` 若直接走 `beginStart`，`child !== null` 那道保险会把还在启动的合法子进程收掉。
   */
  const waitForCurrentAttempt = (attempt: LiveAttempt): Promise<BypassEmbedState> => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const deadline = new Promise<BypassEmbedState>((resolve) => {
      timer = setTimeout(() => resolve(state), config.startTimeoutMs)
      timer.unref?.()
    })
    return Promise.race([attempt.outcome, deadline]).finally(() => {
      if (timer !== null) clearTimeout(timer)
    })
  }

  return {
    state: () => state,
    start: () => {
      if (state.status === 'ready') {
        // 状态说 ready、句柄却已经没了：这是「没人接管的死状态」，不许把过期地址交回去。
        // 先落一条具名失败（界面/通知看得到真实状态与原因），再立刻补起一份——调用方这次就该
        // 拿到新进程，而不是一条本来会自愈的失败。
        if (liveChild() !== null) return Promise.resolve(state)
        input.onLog?.('runtime-lost', { port: state.port, reason: 'no-live-child' })
        fail('runtime-lost: no-live-child')
        return beginStart('autostart')
      }
      // 同一代还在起（超时把调用方放回去之后就是这条）：复用它，不另起一份、也不杀它。
      if (currentAttempt !== null) return waitForCurrentAttempt(currentAttempt)
      return beginStart('start')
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
      state = { status: 'idle' }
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
