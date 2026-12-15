/**
 * Owner: platform/desktop/main（主进程装配）。
 *
 * 主进程事件循环迟滞探针：把「日志空窗 = 有同步长任务」这句推断变成**可指认的数字**。
 *
 * 为什么需要它（2026-12-14，Chief 口径）：冷启动那段 9.9 秒空窗，日志里只是「这段时间没打日志」，
 * 这不等于事件循环被占住——可能只是那段活没有日志。判据必须由探针给：每 `INTERVAL_MS` 排一次
 * `setTimeout`，量它**实际触发比计划晚了多少**；晚超过 `THRESHOLD_MS` 就写一行
 * `main.event-loop-lag {lagMs}`。lagMs 直接就是「这一刻事件循环被一段同步活占住的最长时间」。
 *
 * 口径：
 * - 每 200ms 一次；正常时**零噪音**（≤50ms 一行都不打）。
 * - 只量**本周期**迟滞，不累计：一次 120ms 的停顿之后回到准点就不再报。
 * - 定时器 `unref`，不阻止进程退出；`stop()` 幂等。
 * - 只读诊断：不改任何业务时序，不 await、不阻塞。
 *
 * **撤法（写在这里，别靠记）**：删本文件与其用例，并删 `app.ts` 里三处接线——
 * import 一行、`startMainEventLoopProbe(...)` 一行、`app.once('will-quit', …)` 里 `stop()` 一行。
 * 临时关：环境变量 `MACROBAY_EVENT_LOOP_PROBE=0`。
 *
 * 不 import electron：时钟与调度都注入，用例在无 Electron 环境下即可跑。
 */
import type { AppLogLevel } from '../../observability/logging/appLog'

/** 采样间隔。200ms 足够抓住「一次 >50ms 的停顿」，又便宜到可以常开。 */
export const MAIN_EVENT_LOOP_PROBE_INTERVAL_MS = 200

/** 迟滞门限：超过它才写日志（架构师口径：修完后同一段 ≤50ms）。 */
export const MAIN_EVENT_LOOP_LAG_THRESHOLD_MS = 50

/**
 * 开关：`MACROBAY_EVENT_LOOP_PROBE=0` 关；其余（含未设）开。
 *
 * 诊断期默认开（Chief 2026-12-14）。它是只读诊断、正常零噪音，定位完成后按上面的撤法删掉，
 * 不长期留在正式版里。
 */
export function eventLoopProbeEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.MACROBAY_EVENT_LOOP_PROBE !== '0'
}

export type EventLoopLagProbeOptions = Readonly<{
  log: (level: AppLogLevel, event: string, fields?: Record<string, unknown>) => void
  now?: () => number
  schedule?: (run: () => void, delayMs: number) => unknown
  cancel?: (handle: unknown) => void
  intervalMs?: number
  thresholdMs?: number
}>

export type EventLoopLagProbe = Readonly<{
  /** 开始采样；返回幂等停止函数。 */
  start: () => () => void
  /** 停止（幂等）。 */
  stop: () => void
}>

export function createEventLoopLagProbe(options: EventLoopLagProbeOptions): EventLoopLagProbe {
  const now = options.now ?? (() => Date.now())
  const intervalMs = options.intervalMs ?? MAIN_EVENT_LOOP_PROBE_INTERVAL_MS
  const thresholdMs = options.thresholdMs ?? MAIN_EVENT_LOOP_LAG_THRESHOLD_MS
  const schedule = options.schedule ?? ((run: () => void, delayMs: number) => {
    const timer = setTimeout(run, delayMs)
    // 诊断不许拖住进程退出。
    timer.unref?.()
    return timer
  })
  const cancel = options.cancel ?? ((handle: unknown) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>)
  })

  let running = false
  let handle: unknown = null
  let expectedAt = 0

  function stop(): void {
    if (!running) return
    running = false
    if (handle !== null) {
      cancel(handle)
      handle = null
    }
  }

  function scheduleNext(): void {
    expectedAt = now() + intervalMs
    handle = schedule(tick, intervalMs)
  }

  function tick(): void {
    if (!running) return
    handle = null
    const lag = Math.max(0, Math.round(now() - expectedAt))
    if (lag > thresholdMs) options.log('warn', 'main.event-loop-lag', { lagMs: lag })
    if (running) scheduleNext()
  }

  function start(): () => void {
    if (running) return stop
    running = true
    scheduleNext()
    return stop
  }

  return { start, stop }
}

/**
 * 生产入口：按开关起探针，返回停止函数（幂等）。
 * `app.ts` 在应用就绪后调用一次，并在 `will-quit` 调返回的停止函数。
 */
export function startMainEventLoopProbe(input: Readonly<{
  log: (level: AppLogLevel, event: string, fields?: Record<string, unknown>) => void
  env?: Readonly<Record<string, string | undefined>>
}>): () => void {
  const env = input.env ?? process.env
  if (!eventLoopProbeEnabled(env)) return () => undefined
  return createEventLoopLagProbe({ log: input.log }).start()
}
