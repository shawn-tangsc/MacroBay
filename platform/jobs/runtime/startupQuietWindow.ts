/**
 * 启动静默窗：从进程启动到首帧之后的一小段时间里，**后台作业不许开跑**。
 *
 * 为什么需要（2026-12-09 用户报「启动后首页 loading 很久」）：主进程 CPU 在启动后 40 秒里反复冲到
 * 84–107%，同一时间日志里是 `mi.news-sentiment.scoring.item`、`Square hot topic question` 这类
 * **模型调用**在连续跑。首页的 IPC 与这些后台作业抢同一条主线程，首页不是自己慢，是被饿着。
 *
 * 2026-12-13 实测补上的另一半：冷启动首帧要 20 秒以上，而逾期补跑与 cron 在**首帧之前**就到期了。
 * 原来「没 arm 过就一直开着」，那段于是完全不设防——21 秒里起了 50 个运行（33 个逾期补跑，
 * 含 24 路采集）。它们在首帧前抢的正是画首帧要用的那条主线程。所以窗口改成两段：
 *  - **首帧之前**也算静默期（但只有调度器这种「等它不挂住启动链」的入口能等，见 `includeBeforeFirstFrame`）；
 *  - 首帧到了之后，窗口延长到「首帧 + 10 秒」（只 arm 一次）。
 * 首帧始终不来（渲染层起不来）时不许把后台作业永远挂着：从创建起 `preFirstFrameMaxMs` 到点放开。
 *
 * 语义（Chief 2026-12-09 定，2026-12-13 补首帧前那一段）：
 *  - 只有**后台**作业进窗：定时/启动触发与流水线派发；**用户主动**（点“立即运行”）不受限；
 *  - 进窗的作业**不是丢弃**：等窗口结束再跑，一行 `startup.deferred` 说明谁被推迟到什么时候；
 *  - 窗口结束时**错峰放行**：一次放过一个，隔 `STARTUP_QUIET_RELEASE_STAGGER_MS` 再放下一个
 *    （2026-12-18 实测：30 个 `startup.deferred` 的 `untilMs` 落在同一毫秒，一次全放等于在窗口
 *    末尾制造一次比窗口内更集中的爆发）；
 *  - 只 arm 一次：热更新/重载再打一次首帧不该把窗口无限延长。
 *
 * 本模块不 import Electron、不 import 作业类型：窗口只是「一段有开始有结束的时间」，
 * 谁进窗由调用方（作业运行时）决定，因此可以单独测。
 */
export const STARTUP_QUIET_WINDOW_MS = 10_000

/**
 * 首帧等不到时的上界（从窗口创建算）。渲染层起不来也要把后台作业放开，
 * 不许它们永远挂着。30 秒比本机实测冷启动首帧（23.4 秒）长，不会在慢机器上提前放行。
 */
export const STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS = 30_000

/**
 * 放行步长：窗口一关不是「全放」，而是每 250ms 放一个。
 *
 * 为什么（2026-12-18 实测）：30 个 `startup.deferred` 的 `untilMs` 落在同一毫秒，
 * `settleWaiters()` 在一个同步循环里把 30 个 waiter 全部 resolve，作业运行时随即在
 * 同一 tick 起 30 个运行，每个开头都要同步读写 SQLite。静默窗本来是为了不让后台作业
 * 抢首帧那条主线程，结果却在窗口末尾制造了一次更集中的爆发。错峰后同样 30 个作业摊到
 * 约 7.5 秒里起，主线程每一步只接一份。
 */
export const STARTUP_QUIET_RELEASE_STAGGER_MS = 250

export type StartupQuietWindow = Readonly<{
  /** 静默期是否还没结束（首帧之前也算，见模块说明）。 */
  isClosed: () => boolean
  /** 首帧是否已经到达；没到 = 窗口还没开始计时。 */
  armed: () => boolean
  /** 静默期结束的时刻（毫秒时间戳）：首帧前是创建时刻 + 上界，首帧后是首帧 + quietMs。 */
  endsAt: () => number
  /** 等到静默期结束；已经结束就立刻 resolve。 */
  wait: () => Promise<void>
  /** 由启动编排在**首帧**时调用一次（幂等）。 */
  arm: (at?: number) => void
  /** 被推迟的作业留一行（由作业运行时调用）。 */
  reportDeferred: (definitionId: string) => void
}>

export function createStartupQuietWindow(input: {
  quietMs?: number
  /** 首帧一直不来时的上界；默认 `STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS`。 */
  preFirstFrameMaxMs?: number
  /** 放行步长；默认 `STARTUP_QUIET_RELEASE_STAGGER_MS`。 */
  releaseStaggerMs?: number
  now?: () => number
  /** 推迟观测的出口（生产是 appLog）。 */
  onDeferred?: (info: { jobId: string; untilMs: number }) => void
}): StartupQuietWindow {
  const quietMs = input.quietMs ?? STARTUP_QUIET_WINDOW_MS
  const preFirstFrameMaxMs = input.preFirstFrameMaxMs ?? STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS
  const releaseStaggerMs = input.releaseStaggerMs ?? STARTUP_QUIET_RELEASE_STAGGER_MS
  const now = input.now ?? (() => Date.now())
  const createdAt = now()
  let armedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  /** 错峰放行的链头：非空表示「正在一个一个放」，见 `releaseNextWaiter()`。 */
  let releaseTimer: ReturnType<typeof setTimeout> | undefined
  /** 等窗口结束的人：arm 会把结束时刻往后推，定时器要跟着重挂。 */
  let waiters: Array<() => void> = []
  /**
   * 首帧之前被推迟的作业：那时的「结束时刻」只是上界（首帧一到就会往后推）。
   * 先记下名字，arm 之后按**真实**结束时刻统一记一行——日志里报一个偏早的时刻，
   * 读者会照它去等一个落空的点。
   */
  let pendingDeferred = new Set<string>()
  let deferredTimer: ReturnType<typeof setTimeout> | undefined

  const effectiveEndMs = (): number => armedAt > 0 ? armedAt + quietMs : createdAt + preFirstFrameMaxMs

  function clearTimer(): void {
    if (timer !== undefined) { clearTimeout(timer); timer = undefined }
  }

  /** 把记下的名字按当前结束时刻报出去（arm 或上界到点时各一次）。 */
  function emitDeferred(): void {
    if (deferredTimer !== undefined) { clearTimeout(deferredTimer); deferredTimer = undefined }
    if (pendingDeferred.size === 0) return
    const ids = [...pendingDeferred]
    pendingDeferred = new Set()
    const untilMs = effectiveEndMs()
    for (const jobId of ids) input.onDeferred?.({ jobId, untilMs })
  }

  /** 首帧一直不来：到上界时把名字报出去（那时结束时刻就是上界，不会再有变化）。 */
  function scheduleDeferredFlush(): void {
    if (deferredTimer !== undefined) clearTimeout(deferredTimer)
    const remaining = effectiveEndMs() - now()
    if (remaining <= 0) { emitDeferred(); return }
    const handle = setTimeout(() => { deferredTimer = undefined; emitDeferred() }, remaining)
    handle.unref?.()
    deferredTimer = handle
  }

  /** 到点开始放行；没到就按当前结束时刻重挂一个定时器。 */
  function settleWaiters(): void {
    clearTimer()
    if (waiters.length === 0) return
    const remaining = effectiveEndMs() - now()
    if (remaining <= 0) {
      releaseNextWaiter()
      return
    }
    const handle = setTimeout(settleWaiters, remaining)
    handle.unref?.()
    timer = handle
  }

  /**
   * 一次只放一个；还有人就隔 `releaseStaggerMs` 再放下一个。整条链只挂一个定时器：
   * 已经在放行（`releaseTimer` 非空）时再进来直接返回，不许开出第二条链。
   */
  function releaseNextWaiter(): void {
    if (releaseTimer !== undefined) return
    const resolve = waiters.shift()
    if (resolve === undefined) return
    resolve()
    if (waiters.length === 0) return
    const handle = setTimeout(() => {
      releaseTimer = undefined
      releaseNextWaiter()
    }, releaseStaggerMs)
    handle.unref?.()
    releaseTimer = handle
  }

  return {
    isClosed: () => now() < effectiveEndMs(),
    armed: () => armedAt > 0,
    endsAt: () => effectiveEndMs(),
    arm: (at) => {
      // 只 arm 一次：重载会再打一次首帧，重复 arm 等于把窗口无限往后推。
      if (armedAt > 0) return
      armedAt = at ?? now()
      // 首帧把结束时刻推到「首帧 + quietMs」：先说清被推迟的作业等到什么时候，
      // 再让等着的人按新时刻重挂（已经过期就直接放开）。
      emitDeferred()
      settleWaiters()
    },
    wait: async () => {
      if (now() >= effectiveEndMs()) return
      await new Promise<void>((resolve) => {
        waiters.push(resolve)
        settleWaiters()
      })
    },
    reportDeferred: (definitionId) => {
      if (armedAt > 0) {
        input.onDeferred?.({ jobId: definitionId, untilMs: effectiveEndMs() })
        return
      }
      pendingDeferred.add(definitionId)
      scheduleDeferredFlush()
    }
  }
}

/** 作业运行时需要的最小契约（`createStartupQuietWindow()` 是生产实现）。 */
export type StartupQuietGate = Readonly<{
  isClosed: () => boolean
  armed: () => boolean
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
  /**
   * 首帧之前也算静默期。**只有「等它不会挂住任何启动链」的入口可以开**：调度器的定时回调是
   * 唯一这样的入口（它只是等，没有任何人在 await 它）。`enqueue*` 的调用方可能正被启动链
   * await，首帧前把它们的 promise 挂住就等于把启动链一起挂住——那不是省主线程，是拖慢启动。
   */
  includeBeforeFirstFrame?: boolean
}): Promise<boolean> {
  const gate = input.gate
  if (gate === undefined) return true
  // 首帧还没到：默认不拦（2026-12-09 口径），只有显式点名的入口才等。
  if (!gate.armed() && input.includeBeforeFirstFrame !== true) return true
  if (!gate.isClosed()) return true
  gate.reportDeferred(input.definitionId)
  if (input.coalesce !== true) {
    await gate.wait()
    return true
  }
  const waiting = pendingByGate.get(gate) ?? new Set<string>()
  pendingByGate.set(gate, waiting)
  if (waiting.has(input.definitionId)) return false
  waiting.add(input.definitionId)
  try {
    await gate.wait()
    return true
  } finally {
    waiting.delete(input.definitionId)
  }
}

/** 每个窗口各自记「已经有人在等」的作业（一个应用一份窗口，不会跨应用串）。 */
const pendingByGate = new WeakMap<StartupQuietGate, Set<string>>()
