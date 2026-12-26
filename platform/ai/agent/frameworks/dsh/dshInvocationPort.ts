/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 「让 DSH 干一件事并等它干完」的端口（架构师 2026-12-05 契约 `docs-private/0bf15be`）。
 *
 * 一次调用拿到四态闭集（`completed | failed | timeout | waiting-human`），调用方不需要自己轮询、
 * 也不需要知道 DSH 的字段。地址与 token 只在这一层用（来自 `dshProcess.state()`），
 * **不写日志、不写库、不交给渲染层**；本文件里任何日志都不带 url/token。
 *
 * 今晚实现的是**轮询 run 视图**这条降级路径（契约允许：SSE 断线后就是降级查 run 视图）。
 * run SSE 与 `last-event-id` 重连留作下一笔，接口不变。
 *
 * 四条由端口自己保证、不靠调用方自觉：
 * 1. **同一 session 串行**：同一 bot 的第二笔调用排队（并发会让上下文交错、结果互相污染）；
 * 2. **幂等透出**：`Idempotency-Key` 由调用方给，DSH 侧重放时端口把 `replayed` 透出来；
 * 3. **watchdog**：`running` 且 `idleProbeMs` 内没有新事件/usage 增长 → 先查一次 run 视图，
 *    确无进展才判 `dsh-run-timeout`（总超时只兜底）；
 * 4. **失败映射只一处**：`dshOutcomeOf`（`dshInvocationOutcome.ts`）。
 */
import { dshOutcomeOf, dshWatchdogPolicy, type DshInvocationOutcome, type DshRunSnapshot } from './dshInvocationOutcome'

/** `new-part` 的桥侧结果：`ok` 带新 sessionId；失败把 envelope 的码与短说明交回。 */
export type DshFreshPartTransportOutcome =
  | Readonly<{ ok: true; sessionId: string }>
  | Readonly<{ ok: false; code: string; message?: string }>

/** 传输层只做四件事；HTTP/SSE 的细节在 `dshHttpTransport.ts`，这里不认 URL。 */
export type DshInvocationTransport = Readonly<{
  /** `POST /api/bot/{botId}/messages`：200 已终态、202 在队列。 */
  postMessage: (input: Readonly<{ botId: string; sessionId?: string; text: string; idempotencyKey: string; waitSeconds?: number; signal?: AbortSignal }>) =>
    Promise<Readonly<{ status: number; runId: string; replayed: boolean; snapshot: DshRunSnapshot }>>
  /** run 视图：终态、output、error、pendingAction、usage 都在这里。 */
  readRun: (runId: string) => Promise<DshRunSnapshot | undefined>
  /**
   * 本次 run 的事件（用于 watchdog 的「有没有进展」与 usage 增长）。拿不到就返回 undefined。
   * `events`/`usage` 仍是 bot 正文条数与字符数；`steps`/`tokens` 是 DSH 侧额外的进展信号
   * （长推理/工具调用期间正文还没出现，step 结算与 token 用量已经在推进）。
   */
  readProgress?: (runId: string) => Promise<Readonly<{
    events: number
    usage: number | null
    steps?: number
    tokens?: number
  }> | undefined>
  /**
   * 开一段干净会话（`new-part { manual: true, clean: true }`）：新 sessionId、旧 part 留档，
   * **不删任何东西**。缺这个方法＝这条构建没有该能力（端口回 `dsh-new-part-unsupported`）。
   */
  startFreshPart?: (input: Readonly<{ botId: string; signal?: AbortSignal }>) => Promise<DshFreshPartTransportOutcome>
}>

export type DshInvocationResult = Readonly<{
  outcome: DshInvocationOutcome
  runId: string
  /** 走的是哪条路：`terminal` = 200 回来就终态；`queued` = 202 之后轮询到终态。 */
  mode: 'terminal' | 'queued'
  /** 终态快照里**出现过的键名**（自检日志用；只有键名，不含值）。 */
  fieldNames: readonly string[]
  /** 这一轮里模型调过的工具（终态才可能有）；调用方要把它们当运行步骤回放。 */
  toolCalls?: readonly Readonly<{ name: string; callId: string | null }>[]
  /** DSH 侧认出了同一个 Idempotency-Key，返回的是原来那一跑（不许重复计费/落库）。 */
  replayed: boolean
}>

/**
 * 开干净 part 的失败闭集。**不删会话、不并发**：宿主还在跑上一轮时先排队等它结束再换；
 * 超过等待上限仍是 `dsh-part-busy`，调用方按「换段失败、不落旧 part」处理（用户 2026-12-25 定）。
 */
export type DshFreshPartCode =
  | 'dsh-part-busy'
  | 'dsh-unavailable'
  | 'dsh-unauthorized'
  | 'dsh-route-not-found'
  | 'dsh-new-part-unsupported'
  | 'dsh-new-part-invalid'
  | 'dsh-new-part-aborted'
  | 'dsh-new-part-timeout'
  | 'dsh-new-part-failed'

export type DshFreshPartOutcome =
  | Readonly<{ state: 'started'; sessionId: string }>
  | Readonly<{ state: 'not-started'; code: DshFreshPartCode; detail?: string }>

/** 给组合根落日志用：成功、忙、失败都至少一行，不许静默。 */
export type DshFreshPartEvent = Readonly<{
  botId: string
  state: 'started' | 'not-started'
  sessionId?: string
  code?: DshFreshPartCode
  detail?: string
}>

export type DshInvocationPort = Readonly<{
  invoke: (input: Readonly<{
    botId: string
    /**
     * 这次发到哪条会话；缺省 = 该 bot 的当前前台 part。
     * `startFreshPart` 成功后把它传进来，下一次发送才明确落在新 part 上（而不是靠服务端解析）。
     */
    sessionId?: string
    /** 业务身份串（由业务方按身份拼接，例如 `<业务>:<日期>:<周期>:<语言>`）：同一次业务动作重试不会新建会话。 */
    idempotencyKey: string
    text: string
    /** 由业务给，端口不设默认（长任务 300–600s，短任务 60–120s）。 */
    timeoutMs: number
    /** 轮询间隔；测试用，默认 2s。 */
    pollMs?: number
    /** 让 DSH 服务端等这么久再回（200 终态）；不给就是异步排队（202）。 */
    waitSeconds?: number
    /**
     * 这条分析档希望放行的工具名单。**它不会到达 DSH**（2026-12-12 核实）：
     *
     * - DSH 0.2.2-rc.5 的 prompt 契约 `SessionPromptRequest` 只有
     *   `requestId / sessionId / mode / content / clientTimeZone`，没有工具字段；
     * - ds-bot 的 `send` 只把 `sessionId / text / requestId`（及图片/文件）转给 prompt；
     * - 工具集在**会话/agent** 层由 bot 预设与能力决定，不能按一次运行收窄。
     *
     * 保留这个字段只为调用方类型兼容，**不要**把它塞进 send payload——那是一个假承诺。
     */
    allowedTools?: readonly string[]
    signal?: AbortSignal
  }>) => Promise<DshInvocationResult>

  /**
   * 开一段干净会话：`new-part { botId, manual: true, clean: true }`。
   *
   * 语义与边界（用户 2026-12-07 定、Chief 2026-12-07 派）：
   * - 成功 → `{ state: 'started', sessionId }`；旧 part 进 `bot.segments` 留档，**不删任何东西**；
   * - 同一 bot 已有调用在跑 → 排队等当前轮结束再换；宿主报忙时反复重试到上限，
   *   超限仍返回 `dsh-part-busy`，由调用方具名失败、**不退回旧 part**（用户 2026-12-25 定）；
   * - 开不出来（服务端拒绝/网络/超时/取消）→ `not-started` + 具名码，**永不抛**；调用方据此
   *   具名失败、不落旧 part。
   */
  startFreshPart: (input: Readonly<{ botId: string; signal?: AbortSignal }>) => Promise<DshFreshPartOutcome>
}>

const TERMINAL = new Set(['completed', 'stopped', 'failed'])

/**
 * 桥只给 `bot/refused` + 一句人话，没有结构化「忙」码；这三句是 ds-bot 0.4.7 的忙/不可切换
 * 原话（`parts.js` 的 `recoverNewPart`）。措辞变了也只是降级成 `dsh-new-part-failed`——
 * 仍然是具名失败、仍然不阻塞、仍然走旧 part，不会变成静默或抢跑。
 */
const FRESH_PART_BUSY_MESSAGES: ReadonlySet<string> = new Set([
  'Wait for the current turn to finish before starting a new part',
  'This conversation is already moving to a new part',
  'Could not start a new part right now'
])

function classifyFreshPartFailure(code: string, message?: string): DshFreshPartCode {
  if (code === 'dsh-unavailable' || code === 'http-405') return 'dsh-unavailable'
  if (code === 'dsh-unauthorized') return 'dsh-unauthorized'
  if (code === 'dsh-route-not-found') return 'dsh-route-not-found'
  if (code === 'dsh-new-part-invalid') return 'dsh-new-part-invalid'
  if (code === 'dsh-new-part-timeout') return 'dsh-new-part-timeout'
  if (code === 'dsh-new-part-aborted') return 'dsh-new-part-aborted'
  if (message !== undefined && FRESH_PART_BUSY_MESSAGES.has(message.trim())) return 'dsh-part-busy'
  return 'dsh-new-part-failed'
}

export function createDshInvocationPort(deps: Readonly<{
  transport: DshInvocationTransport
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** 卡死判据：这么久没有任何事件/usage 增长 → 先查 run 视图。契约注释里写死 120s。 */
  idleProbeMs?: number
  /** 开 part 的结果出口（成功/忙/失败都发一次）：组合根据此落一行结构化日志。 */
  onFreshPart?: (event: DshFreshPartEvent) => void
  /**
   * 队列每一跳的日志出口（2026-12-13 真机：ask 卡在 port 这一跳，日志里分不出是排队还是没发出去）。
   * 每一跳四态各一行，带 botId 与幂等键，能按单串起来：queued → sent → dequeued／cancelled。
   */
  log?: (event: string, fields: Record<string, unknown>) => void
  /**
   * 排队等上一个调用的上限（**不许无限等**）。不传就用卡死判据那个值，
   * 免得再添一个凭空的数字：同一个人上一轮跑太久时，这一问应当具名失败，而不是被吊死。
   */
  queueWaitMs?: number
  /**
   * 换段撞上宿主「当前轮还没结束」（dsh-part-busy）时最多等多久：忙就排队等这一轮结束再换，
   * 不把新任务退到旧 part（用户 2026-12-25 定）。默认 15 分钟，与同 bot 车道租期同源。
   */
  freshPartBusyWaitMs?: number
  /** 忙时重试换段的间隔，默认 1 秒。 */
  freshPartBusyPollMs?: number
}>): DshInvocationPort {
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const idleProbeMs = deps.idleProbeMs ?? dshWatchdogPolicy.idleProbeMs
  // 同一 bot 串行：前一笔没回来之前，后一笔在这里排队（不是并发）。
  const queues = new Map<string, Promise<unknown>>()
  const queueWaitMs = deps.queueWaitMs ?? idleProbeMs
  const freshPartBusyWaitMs = deps.freshPartBusyWaitMs ?? 15 * 60_000
  const freshPartBusyPollMs = deps.freshPartBusyPollMs ?? 1_000
  const logHop = (event: string, fields: Record<string, unknown>): void => { deps.log?.(event, fields) }

  /**
   * 排队 + 执行，但**排队要有上限**（2026-12-13 真机：ask 在 port 这一跳等满 45 秒，日志里一行都没有）。
   *
   * 等不到就具名返回 `dsh-queue-timeout`（`runExclusive.skipped`），并把这一个排队位标记成 cancelled——
   * 它轮到时**不会真的发出去**，也就不会在放弃之后还占着同一个 bot。
   */
  const runExclusiveQueued = async <T>(
    botId: string, idempotencyKey: string | undefined,
    task: () => Promise<T>,
    skipped: T
  ): Promise<T> => {
    const busy = queues.has(botId)
    if (busy) logHop('dsh-invocation-queued', { bot: botId, key: idempotencyKey ?? null })
    const previous = queues.get(botId) ?? Promise.resolve()
    const state = { started: false, cancelled: false }
    const current = previous.then(() => {
      if (state.cancelled) { logHop('dsh-invocation-cancelled', { bot: botId, key: idempotencyKey ?? null }); return skipped }
      state.started = true
      logHop('dsh-invocation-sent', { bot: botId, key: idempotencyKey ?? null })
      return task()
    })
    queues.set(botId, current.catch(() => undefined))
    try {
      // 排队上限只约束「还没开始」的那一段；开始之后由调用方自己的 deadline 管。
      if (busy) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const expired = new Promise<'waiting' | 'expired'>((resolve) => {
          timer = setTimeout(() => resolve('expired'), queueWaitMs)
        })
        const raced = await Promise.race([current.then(() => 'waiting' as const), expired])
        if (timer !== undefined) clearTimeout(timer)
        if (raced === 'expired' && !state.started) {
          state.cancelled = true
          logHop('dsh-invocation-dequeued', { bot: botId, key: idempotencyKey ?? null, reason: 'queue-timeout' })
          return skipped
        }
      }
      return await current
    } finally {
      if (queues.get(botId) === current) queues.delete(botId)
    }
  }

  const runExclusive = async <T>(botId: string, task: () => Promise<T>): Promise<T> => {
    const previous = queues.get(botId) ?? Promise.resolve()
    const current = previous.then(task, task)
    queues.set(botId, current.catch(() => undefined))
    try {
      return await current
    } finally {
      if (queues.get(botId) === current) queues.delete(botId)
    }
  }

  /**
   * 用**真定时器**给一跳压上限（不走注入的 `sleep`，那条是给轮询节拍用的：
   * 测试里把它换成「立即返回」是为了免等，不能用它判「这一跳超时了」）。
   */
  const raceTimeout = async <T>(promise: Promise<T>, ms: number): Promise<T | undefined> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms) })
    // 被放弃的那一侧不许变成未处理拒绝。
    void promise.catch(() => undefined)
    try {
      return await Promise.race([promise, expired])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  const finishFreshPart = (botId: string, outcome: DshFreshPartOutcome): DshFreshPartOutcome => {
    deps.onFreshPart?.({
      botId,
      state: outcome.state,
      ...(outcome.state === 'started'
        ? { sessionId: outcome.sessionId }
        : { code: outcome.code, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }) })
    })
    return outcome
  }

  return Object.freeze({
    startFreshPart: (input) => {
      const signalAborted = (): boolean => input.signal?.aborted === true
      // 用户 2026-12-24 定：任务开始前换干净 part 没有特例。同一 bot 已有调用在跑时，
      // **排在它后面等当前轮结束再换段**（不再立刻回 dsh-part-busy 让新任务落旧 part）。
      // 排队只在同一 bot 的调用队列里串行；不同 bot 互不影响。
      return runExclusive(input.botId, async () => {
        const busyDeadline = now() + freshPartBusyWaitMs
        let busyLogged = false
        for (;;) {
          if (signalAborted()) {
            return finishFreshPart(input.botId, { state: 'not-started', code: 'dsh-new-part-aborted' })
          }
          const start = deps.transport.startFreshPart
          if (start === undefined) {
            return finishFreshPart(input.botId, { state: 'not-started', code: 'dsh-new-part-unsupported' })
          }
          let raw
          try {
            raw = await start({
              botId: input.botId,
              ...(input.signal === undefined ? {} : { signal: input.signal })
            })
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error)
            const aborted = error instanceof Error && error.name === 'AbortError'
            const code: DshFreshPartCode = aborted
              ? (signalAborted() ? 'dsh-new-part-aborted' : 'dsh-new-part-timeout')
              : 'dsh-new-part-failed'
            return finishFreshPart(input.botId, { state: 'not-started', code, detail })
          }
          if (raw.ok) {
            return finishFreshPart(input.botId, { state: 'started', sessionId: raw.sessionId })
          }
          const code = classifyFreshPartFailure(raw.code, raw.message)
          if (code === 'dsh-part-busy' && !signalAborted() && now() < busyDeadline) {
            if (!busyLogged) {
              busyLogged = true
              logHop('dsh-new-part-busy-wait', {
                bot: input.botId, waitMs: freshPartBusyWaitMs, pollMs: freshPartBusyPollMs
              })
            }
            await sleep(freshPartBusyPollMs)
            continue
          }
          return finishFreshPart(input.botId, {
            state: 'not-started',
            code,
            ...(raw.message === undefined ? {} : { detail: raw.message })
          })
        }
      })
    },

    invoke: (input) => runExclusiveQueued(input.botId, input.idempotencyKey, async () => {
      /**
       * **发送这一跳也要有上限**（用户 2026-12-08 05:2x：冷启动时消息没送进去，运行卡在 running 47 分钟）。
       *
       * 之前只有「每一次读」被压了上限，`postMessage` 仍是裸 await：宿主收下连接却永不应答时，
       * 它永远不返回，后面的轮询循环根本没有机会开始——io 停在 `inflight`、界面一直「没反应」。
       * 到点按**具名失败**收尾（`dsh-send-timeout`，可重试），不许把调用方吊在这里。
       */
      const posted = await raceTimeout(deps.transport.postMessage({
        botId: input.botId,
        ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
        text: input.text, idempotencyKey: input.idempotencyKey,
        ...(input.waitSeconds === undefined ? {} : { waitSeconds: input.waitSeconds }),
        ...(input.signal === undefined ? {} : { signal: input.signal })
      }), input.timeoutMs)
      if (posted === undefined) {
        return {
          runId: input.botId,
          replayed: false,
          mode: 'queued' as const,
          fieldNames: [],
          outcome: {
            state: 'failed' as const, runId: input.botId, code: 'dsh-send-timeout' as const,
            detail: `postMessage exceeded ${input.timeoutMs}ms`, retryable: true
          }
        }
      }
      const startedAt = now()
      const deadline = startedAt + input.timeoutMs
      /**
       * 每一次读都要有上限（用户 2026-12-08：一条运行卡在 running 47 分钟，第二问永远 inflight）。
       *
       * 根因：循环条件 `now() < deadline` 只在**每圈返回之后**才被检查；一旦某次 `readRun`
       * 卡住不返回（宿主那边挂起），循环就再也走不到判断，整条运行永远不结束——超时预算形同虚设。
       * 所以把每次读也压在一个上限里：到点当作「这次没读到」，循环继续，最终由 deadline 收尾。
       */
      const bounded = async <T>(promise: Promise<T>, ms: number): Promise<T | undefined> =>
        Promise.race([promise, sleep(ms).then(() => undefined)])
      let snapshot = posted.snapshot
      let lastActivity = now()
      const readProgressOf = deps.transport.readProgress
      let lastProgress = readProgressOf === undefined
        ? undefined
        : await bounded(readProgressOf(posted.runId), input.pollMs ?? 2_000).catch(() => undefined)
      // 基线那次读数已经有内容 = 这一轮确实开始过（否则会把「跑过但首轮无新文本」误判成从未开始）。
      let sawProgress = lastProgress !== undefined && (
        lastProgress.events > 0
        || (lastProgress.usage ?? 0) > 0
        || (lastProgress.steps ?? 0) > 0
        || (lastProgress.tokens ?? 0) > 0
      )
      // 见过的最大进展：用来区分「从未开始」与「跑一半卡住」（两个码，重试策略不同）。
      const settle = (current: DshRunSnapshot | undefined, timedOut: boolean, neverStarted = false): DshInvocationResult => ({
        runId: posted.runId,
        replayed: posted.replayed,
        mode: posted.status === 200 ? 'terminal' as const : 'queued' as const,
        fieldNames: current === undefined ? [] : Object.keys(current).sort(),
        ...(current?.toolCalls === undefined ? {} : { toolCalls: current.toolCalls }),
        outcome: dshOutcomeOf(current, { timedOut, ...(neverStarted ? { neverStarted: true } : {}) })
      })
      // 200 = 已经终态：不用等，直接映射。
      if (posted.status === 200 && TERMINAL.has(snapshot.status)) {
        logHop('dsh-invocation-dequeued', { bot: input.botId, key: input.idempotencyKey ?? null, reason: 'terminal' })
        return settle(snapshot, false)
      }
      while (now() < deadline) {
        await sleep(input.pollMs ?? 2_000)
        snapshot = (await bounded(deps.transport.readRun(posted.runId), input.pollMs ?? 2_000)) ?? snapshot
        const progress = await deps.transport.readProgress?.(posted.runId).catch(() => undefined)
        if (progress !== undefined && lastProgress !== undefined
          && (progress.events !== lastProgress.events
            || progress.usage !== lastProgress.usage
            || progress.steps !== lastProgress.steps
            || progress.tokens !== lastProgress.tokens)) {
          lastActivity = now()
          sawProgress = true
        }
        // 首轮就有任何事件也算「开始过」（progress 从无到有）。
        if (progress !== undefined && lastProgress === undefined && (
          progress.events > 0
          || (progress.usage ?? 0) > 0
          || (progress.steps ?? 0) > 0
          || (progress.tokens ?? 0) > 0
        )) {
          sawProgress = true
        }
        lastProgress = progress ?? lastProgress
        // 终态（含 waiting-human）立刻返回：等人审批不占超时预算。
        if (snapshot.status === 'completed' || snapshot.status === 'stopped' || snapshot.status === 'failed'
          || (snapshot.pendingAction !== undefined && snapshot.pendingAction !== null)) {
          return settle(snapshot, false)
        }
        // watchdog：这么久没有任何进展 → 先查一次 run 视图确认（已经查过，用最新快照判），仍 running 才判超时。
        if (now() - lastActivity >= idleProbeMs) {
          const fresh = await bounded(deps.transport.readRun(posted.runId), input.pollMs ?? 2_000)
          if (fresh !== undefined && (fresh.status === 'completed' || fresh.status === 'stopped' || fresh.status === 'failed')) return settle(fresh, false)
          return settle(fresh ?? snapshot, true, !sawProgress)
        }
      }
      return settle(snapshot, true, !sawProgress)
    }, {
      runId: input.botId,
      replayed: false,
      mode: 'queued' as const,
      fieldNames: [],
      outcome: {
        state: 'failed' as const, runId: input.botId, code: 'dsh-queue-timeout' as const,
        detail: `another run for ${input.botId} did not finish within ${queueWaitMs}ms (queue wait cap)`, retryable: true
      }
    })
  })
}
