import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * 同一会话的工作串行（2026-12-09 裁定 §H，2026-12-15 申猴真库串台后落地）。
 *
 * 为什么单位是「一次工作」而不是「一问」：DSH 的同一会话不按我们的一次调用排队，两条新闻
 * 各问各的时会互相插进对方的问题与回答之间——A 的第 5 问读到了 B 的第 1 问的新闻。
 * 一次工作（一条新闻的 q1–q7、一次发布分析、一次复盘）必须整段占住会话；跨会话互不阻塞。
 *
 * 三条边界：
 * 1. **不猜会话**：`laneKey` 由调用方传运行时真正在用的那条会话键；没传就拒绝。
 * 2. **排队不冻结数据**：拿到车道之后调用方才取快照（调用方顺序：排队 → 拿到 → 冻结 → 问答）。
 * 3. **不提前放行换吞吐**：租期到只记一行并锁住车道，任务自己结束才放下一件；运行行被判终态后
 *    调用 `forceRelease(workKey)` 是唯一的人工出口（永不返回的那一单）。
 *
 * 纯 TS、内存态：没有持久化、没有定时器调度、没有 Electron，不复制 `@platform/jobs` 的作业语义。
 */
export const conversationLanePolicy = Object.freeze({
  /** 每车道排队深度上限：超了具名拒，不无界堆积。 */
  maxQueueDepth: 32,
  /**
   * 默认租期。与产品侧 `analysisRunStallPolicy.stalledAfterMs` 同源（15 分钟）；
   * 平台不 import 产品策略，调用方要更短/更长就显式传 `leaseMs`。
   */
  defaultLeaseMs: 15 * 60_000
})

export type ConversationLaneRunResult<T> = Readonly<{
  value: T
  queueWaitMs: number
  runMs: number
}>

export type ConversationLaneStatus = Readonly<{
  laneKeyHash: string
  depth: number
  runningWorkKey: string | null
  leaseExpired: boolean
}>

export type ConversationLaneErrorCode =
  | 'lane-key-missing'
  | 'lane-work-key-missing'
  | 'lane-reentrant'
  | 'lane-busy'

export class ConversationLaneError extends Error {
  constructor(readonly code: ConversationLaneErrorCode) {
    super(code)
    this.name = 'ConversationLaneError'
  }
}

export type ConversationLaneLog = (event: string, fields: Readonly<Record<string, unknown>>) => void

export type ConversationLane = Readonly<{
  run<T>(
    input: Readonly<{ laneKey: string; workKey: string; leaseMs?: number }>,
    task: () => Promise<T>
  ): Promise<ConversationLaneRunResult<T>>
  status(): readonly ConversationLaneStatus[]
  /** 只许在运行行已被判终态之后调用：放行下一件，被放弃的那一单以后回来也不再改车道。 */
  forceRelease(workKey: string): void
}>

type LeaseTimer = Readonly<{ cancel: () => void }>

type Job = {
  laneKey: string
  workKey: string
  leaseMs: number
  enqueuedAt: number
  startedAt?: number
  task: () => Promise<unknown>
  resolve: (result: ConversationLaneRunResult<unknown>) => void
  reject: (error: unknown) => void
  promise: Promise<ConversationLaneRunResult<unknown>>
  timer?: LeaseTimer
}

type Lane = {
  key: string
  queue: Job[]
  running?: Job
  leaseExpired: boolean
}

const identityOf = (job: Readonly<Pick<Job, 'laneKey' | 'workKey'>>): string => `${job.laneKey}\u0000${job.workKey}`

/** 日志只要一个可对照的短指纹，原会话键不落日志。 */
export function laneKeyHashOf(laneKey: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < laneKey.length; index += 1) {
    hash ^= laneKey.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

const defaultSchedule = (callback: () => void, ms: number): LeaseTimer => {
  const timer = setTimeout(callback, ms)
  // 租期看守不该拖住进程退出：它只负责标记与留痕，不是工作本身。
  ;(timer as unknown as { unref?: () => void }).unref?.()
  return { cancel: () => clearTimeout(timer) }
}

export function createConversationLane(deps: Readonly<{
  now?: () => number
  log?: ConversationLaneLog
  scheduleTimeout?: (callback: () => void, ms: number) => LeaseTimer
}> = {}): ConversationLane {
  const now = deps.now ?? (() => Date.now())
  const log: ConversationLaneLog = deps.log ?? ((event, fields) => {
    console.log(JSON.stringify({ marker: event, ...fields }))
  })
  const schedule = deps.scheduleTimeout ?? defaultSchedule
  const lanes = new Map<string, Lane>()
  const byWorkKey = new Map<string, Job>()
  const context = new AsyncLocalStorage<string>()

  const laneOf = (key: string): Lane => {
    const existing = lanes.get(key)
    if (existing !== undefined) return existing
    const created: Lane = { key, queue: [], leaseExpired: false }
    lanes.set(key, created)
    return created
  }

  const onLeaseExpired = (lane: Lane, job: Job): void => {
    if (lane.running !== job || lane.leaseExpired) return
    lane.leaseExpired = true
    log('conversation-lane-lease-expired', {
      workKey: job.workKey, laneKeyHash: laneKeyHashOf(lane.key), leaseMs: job.leaseMs
    })
  }

  const settle = (
    lane: Lane,
    job: Job,
    outcome: Readonly<{ ok: true; value: unknown }> | Readonly<{ ok: false; error: unknown }>
  ): void => {
    job.timer?.cancel()
    job.timer = undefined
    const startedAt = job.startedAt ?? now()
    const queueWaitMs = startedAt - job.enqueuedAt
    const runMs = now() - startedAt
    log('conversation-lane-work', {
      workKey: job.workKey,
      laneKeyHash: laneKeyHashOf(lane.key),
      queueWaitMs,
      runMs,
      outcome: outcome.ok ? 'ok' : 'failed'
    })

    if (lane.running === job) {
      lane.running = undefined
      byWorkKey.delete(identityOf(job))
      if (lane.leaseExpired) {
        // 任务自己结束 = 这一件工作真的做完了，不是「提前放行」；永不返回的那条走 forceRelease。
        lane.leaseExpired = false
        log('conversation-lane-settled-after-lease-expiry', {
          workKey: job.workKey, laneKeyHash: laneKeyHashOf(lane.key), runMs
        })
      }
      startNext(lane)
    }

    if (outcome.ok) job.resolve({ value: outcome.value, queueWaitMs, runMs })
    else job.reject(outcome.error)
  }

  const startNext = (lane: Lane): void => {
    if (lane.running !== undefined) return
    const job = lane.queue.shift()
    if (job === undefined) {
      lanes.delete(lane.key)
      return
    }
    lane.running = job
    job.startedAt = now()
    job.timer = schedule(() => onLeaseExpired(lane, job), job.leaseMs)
    const executed = context.run(lane.key, async () => job.task())
    executed.then(
      (value) => settle(lane, job, { ok: true, value }),
      (error) => settle(lane, job, { ok: false, error })
    )
  }

  const run = <T>(
    input: Readonly<{ laneKey: string; workKey: string; leaseMs?: number }>,
    task: () => Promise<T>
  ): Promise<ConversationLaneRunResult<T>> => {
    const laneKey = input.laneKey.trim()
    if (laneKey === '') return Promise.reject(new ConversationLaneError('lane-key-missing'))
    const workKey = input.workKey.trim()
    if (workKey === '') return Promise.reject(new ConversationLaneError('lane-work-key-missing'))
    // 任务里再对同一会话入队会死等自己：直接具名拒，别让它在 FIFO 里陪葬。
    if (context.getStore() === laneKey) return Promise.reject(new ConversationLaneError('lane-reentrant'))

    const identity = `${laneKey}\u0000${workKey}`
    const existing = byWorkKey.get(identity)
    if (existing !== undefined) return existing.promise as Promise<ConversationLaneRunResult<T>>

    const lane = laneOf(laneKey)
    if (lane.queue.length >= conversationLanePolicy.maxQueueDepth) {
      return Promise.reject(new ConversationLaneError('lane-busy'))
    }

    let resolveJob!: (result: ConversationLaneRunResult<unknown>) => void
    let rejectJob!: (error: unknown) => void
    const promise = new Promise<ConversationLaneRunResult<unknown>>((resolve, reject) => {
      resolveJob = resolve
      rejectJob = reject
    })
    const job: Job = {
      laneKey, workKey,
      leaseMs: input.leaseMs !== undefined && input.leaseMs > 0 ? input.leaseMs : conversationLanePolicy.defaultLeaseMs,
      enqueuedAt: now(),
      task,
      resolve: resolveJob,
      reject: rejectJob,
      promise
    }
    byWorkKey.set(identity, job)
    lane.queue.push(job)
    startNext(lane)
    return promise as Promise<ConversationLaneRunResult<T>>
  }

  const status = (): readonly ConversationLaneStatus[] => [...lanes.values()]
    .filter((lane) => lane.running !== undefined || lane.queue.length > 0)
    .map((lane) => ({
      laneKeyHash: laneKeyHashOf(lane.key),
      depth: lane.queue.length,
      runningWorkKey: lane.running?.workKey ?? null,
      leaseExpired: lane.leaseExpired
    }))
    .sort((left, right) => left.laneKeyHash.localeCompare(right.laneKeyHash))

  const forceRelease = (workKey: string): void => {
    for (const lane of lanes.values()) {
      const job = lane.running
      if (job === undefined || job.workKey !== workKey) continue
      job.timer?.cancel()
      job.timer = undefined
      lane.running = undefined
      lane.leaseExpired = false
      byWorkKey.delete(identityOf(job))
      log('conversation-lane-force-released', { workKey, laneKeyHash: laneKeyHashOf(lane.key) })
      startNext(lane)
      return
    }
  }

  return Object.freeze({ run, status, forceRelease })
}

/** 进程内唯一那条车道：按会话键分段，各线共用同一份排队事实。 */
export const conversationLane = createConversationLane()
