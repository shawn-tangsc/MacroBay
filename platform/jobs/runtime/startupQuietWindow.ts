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
 * 等到静默窗结束（没关窗就立刻返回）。调用方决定谁该等——「谁是用户」属于入口语义，
 * 归 `jobDispatchDeferral`；这里只管「等」。
 */
export async function awaitStartupQuietWindow(input: {
  gate: StartupQuietGate | undefined
  definitionId: string
  /**
   * 定时触发用：窗口内同一作业只留**一次**待跑（多出来的 tick 返回 false，不排队）。
   * 不合并的话，1 秒一次的间隔作业会在 10 秒窗内排下 10 次，窗口一开同时跑 10 份。
   */
  coalesce?: boolean
}): Promise<boolean> {
  if (input.gate === undefined || !input.gate.isClosed()) return true
  input.gate.reportDeferred(input.definitionId)
  if (input.coalesce !== true) {
    await input.gate.wait()
    return true
  }
  const waiting = pendingByGate.get(input.gate) ?? new Set<string>()
  pendingByGate.set(input.gate, waiting)
  if (waiting.has(input.definitionId)) return false
  waiting.add(input.definitionId)
  try {
    await input.gate.wait()
    return true
  } finally {
    waiting.delete(input.definitionId)
  }
}

/** 每个窗口各自记「已经有人在等」的作业（一个应用一份窗口，不会跨应用串）。 */
const pendingByGate = new WeakMap<StartupQuietGate, Set<string>>()
