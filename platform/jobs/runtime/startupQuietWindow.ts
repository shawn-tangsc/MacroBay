/**
 * 启动静默窗：首帧之后的一小段时间里，**后台作业不许开跑**。
 *
 * 为什么需要（2026-12-09 用户报「启动后首页 loading 很久」）：主进程 CPU 在启动后 40 秒里反复冲到
 * 84–107%，同一时间日志里是 `mi.news-sentiment.scoring.item`、`Square hot topic question` 这类
 * **模型调用**在连续跑。首页的 IPC 与这些后台作业抢同一条主线程，首页不是自己慢，是被饿着。
 *
 * 语义（Chief 2026-12-09 定）：
 *  - 窗口从**首帧**开始计时（不是进程启动），默认 10 秒；没等到首帧就一直不关（没人等，也就没有抢的问题）；
 *  - 只有**后台**作业进窗：定时/启动触发与流水线派发；**用户主动**（点“立即运行”）不受限；
 *  - 进窗的作业**不是丢弃**：等窗口结束再跑，一行 `startup.deferred` 说明谁被推迟到什么时候；
 *  - 只 arm 一次：热更新/重载再打一次首帧不该把窗口无限延长。
 *
 * 本模块不 import Electron、不 import 作业类型：窗口只是「一段有开始有结束的时间」，
 * 谁进窗由调用方（作业运行时）决定，因此可以单独测。
 */
export const STARTUP_QUIET_WINDOW_MS = 10_000

export type StartupQuietWindow = Readonly<{
  /** 静默窗是否还没结束。没 arm 过就一直是 false（不拦任何事）。 */
  isClosed: () => boolean
  /** 静默窗结束的时刻（毫秒时间戳）；没 arm 过是 0。 */
  endsAt: () => number
  /** 等到静默窗结束；没 arm 或已经结束就立刻 resolve。 */
  wait: () => Promise<void>
  /** 由启动编排在**首帧**时调用一次（幂等）。 */
  arm: (at?: number) => void
  /** 被推迟的作业留一行（由作业运行时调用）。 */
  reportDeferred: (definitionId: string) => void
}>

export function createStartupQuietWindow(input: {
  quietMs?: number
  now?: () => number
  /** 推迟观测的出口（生产是 appLog）。 */
  onDeferred?: (info: { jobId: string; untilMs: number }) => void
}): StartupQuietWindow {
  const quietMs = input.quietMs ?? STARTUP_QUIET_WINDOW_MS
  const now = input.now ?? (() => Date.now())
  let untilMs = 0

  return {
    isClosed: () => untilMs > 0 && now() < untilMs,
    endsAt: () => untilMs,
    arm: (at) => {
      // 只 arm 一次：重载会再打一次首帧，重复 arm 等于把窗口无限往后推。
      if (untilMs > 0) return
      untilMs = (at ?? now()) + quietMs
    },
    wait: async () => {
      const remaining = untilMs - now()
      if (remaining <= 0) return
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining)
        timer.unref?.()
      })
    },
    reportDeferred: (definitionId) => {
      input.onDeferred?.({ jobId: definitionId, untilMs })
    }
  }
}

/** 一次派发是从哪来的：只有 `manual`（用户点的）不受静默窗限制。 */
export type DispatchOrigin = 'scheduled' | 'startup' | 'definition' | 'manual'

/** 作业运行时需要的最小契约（`createStartupQuietWindow()` 是生产实现）。 */
export type StartupQuietGate = Readonly<{
  isClosed: () => boolean
  endsAt: () => number
  wait: () => Promise<void>
  reportDeferred: (definitionId: string) => void
}>

/** 一次性运行：`bypassStartupQuiet` 只给用户动作（回放、立即运行某个任务）。 */
export type EnqueueDefinitionOptions = { bypassStartupQuiet?: boolean }

/** 运行已注册作业一次：自动路径（启动补跑、随采集触发的分析）传 `deferDuringStartupQuiet`。 */
export type EnqueueManualOptions = { deferDuringStartupQuiet?: boolean }

/**
 * 后台派发要不要先等静默窗。
 *
 * 放在这里而不是作业运行时里的理由：这是**静默窗的策略**，作业运行时只负责在派发口调用它；
 * 策略与实现同处一个模块，改动窗口语义时不必去读 500 行的运行时。
 */
export async function awaitStartupQuietGate(input: {
  gate: StartupQuietGate | undefined
  origin: DispatchOrigin
  definitionId: string
  /** 等待期间运行时可能被停掉：由调用方给一个现取的判断。 */
  isStopped: () => boolean
}): Promise<'proceed' | 'stopped'> {
  if (input.origin === 'manual' || input.gate === undefined || !input.gate.isClosed()) return 'proceed'
  input.gate.reportDeferred(input.definitionId)
  await input.gate.wait()
  return input.isStopped() ? 'stopped' : 'proceed'
}
