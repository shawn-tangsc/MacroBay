/**
 * 把「每次变化都推一整包」合并成「每 `intervalMs` 至多一次尾包」。
 *
 * 为什么需要（2026-12-09 卡顿）：`AgentSessionRuntimeService.emitChunk` 每收到一个流式块就
 * `emitSnapshot()`，`app.ts` 的订阅者随即把**整份快照**经 IPC 推给主窗——一个长回答有多少块就推多少次，
 * 每次都是一次深度结构化克隆。主窗渲染进程因此长期空转 16–20% CPU、内存抖到 1.3GB。
 *
 * 语义边界（Chief 2026-12-09 定）：**只合并推送，不合并事实**。
 *  - 状态本身每次写入都是最新的（本模块不碰 state）；
 *  - 被合并掉的中间包不再补发：它们是快照，不是增量，读者要的永远是最后那一份；
 *  - 尾包必达：窗口结束时把最后一次的值发出去，所以流式文字延迟 ≤ intervalMs。
 *
 * 直播优先：**第一个 push 立刻发**（不等窗口），这样点下去就有反应；窗口内的后续合并。
 */
export const BROADCAST_COALESCE_INTERVAL_MS = 200
/** 整包 JSON 字节数最多每 5 秒采样一次：量它本身就要序列化，不能每次发送都量。 */
const PAYLOAD_MEASURE_EVERY_MS = 5_000
/** 统计行每 10 秒一条：既有数，又不刷屏。 */
const STATS_EVERY_MS = 10_000

export type BroadcastStats = Readonly<{
  channel: string
  /** 这段时间里 `push` 被调了几次（合并前）。 */
  received: number
  /** 真正发出去几次。 */
  sent: number
  /** 被合并掉的次数（received − sent）。 */
  dropped: number
  /** 最近一次采样的整包字节数；这一窗口没采样就是 null。 */
  payloadBytes: number | null
}>

export type CoalescedBroadcast<T> = Readonly<{
  push: (value: T) => void
  /** 立刻把待发的尾包发出去（例如窗口/窗口关闭、退出前）。 */
  flush: () => void
}>

export function createCoalescedBroadcast<T>(input: {
  channel: string
  send: (value: T) => void
  /** 注入的字节数测量（生产是 `JSON.stringify(value).length`）；不传就不量。 */
  measureBytes?: (value: T) => number
  intervalMs?: number
  now?: () => number
  schedule?: (run: () => void, delayMs: number) => unknown
  cancel?: (handle: unknown) => void
  onStats?: (stats: BroadcastStats) => void
}): CoalescedBroadcast<T> {
  const intervalMs = input.intervalMs ?? BROADCAST_COALESCE_INTERVAL_MS
  const now = input.now ?? (() => Date.now())
  const schedule =
    input.schedule ?? ((run: () => void, delayMs: number) => setTimeout(run, delayMs) as unknown)
  const cancel = input.cancel ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))

  let windowHandle: unknown | null = null
  let latest: T | undefined
  let received = 0
  let sent = 0
  let payloadBytes: number | null = null
  let measuredAt = Number.NEGATIVE_INFINITY
  let statsSince = now()

  function emit(value: T): void {
    const at = now()
    if (input.measureBytes !== undefined && at - measuredAt >= PAYLOAD_MEASURE_EVERY_MS) {
      measuredAt = at
      payloadBytes = input.measureBytes(value)
    }
    sent += 1
    input.send(value)
  }

  function reportStats(): void {
    const at = now()
    if (at - statsSince < STATS_EVERY_MS) return
    if (received > 0 && input.onStats !== undefined) {
      input.onStats({
        channel: input.channel,
        received,
        sent,
        dropped: received - sent,
        payloadBytes
      })
    }
    received = 0
    sent = 0
    payloadBytes = null
    statsSince = at
  }

  function openWindow(): void {
    windowHandle = schedule(() => {
      windowHandle = null
      const pending = latest
      latest = undefined
      if (pending !== undefined) {
        emit(pending)
        // 窗口内还有新的就继续开窗；没有就回到空闲，下一次 push 立刻发。
        openWindow()
      }
      reportStats()
    }, intervalMs)
  }

  function push(value: T): void {
    received += 1
    latest = value
    if (windowHandle === null) {
      const first = latest
      latest = undefined
      emit(first)
      openWindow()
    }
    reportStats()
  }

  function flush(): void {
    if (windowHandle !== null) {
      cancel(windowHandle)
      windowHandle = null
    }
    const pending = latest
    latest = undefined
    if (pending !== undefined) emit(pending)
    reportStats()
  }

  return { push, flush }
}
