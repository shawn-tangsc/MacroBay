/**
 * 启动期后台工作的**门**：等渲染层首帧（有上界）之后再跑，且再等一个短延迟。
 *
 * 为什么要有它（2026-12-04 实测，`app.log` 12-04 13:14 那次启动）：
 *
 * - `window-shown` 05:14:24.3 → 渲染层开始执行 05:14:51.6，中间 27.3 秒主进程在跑启动迁移；
 *   `data-ready` 22.6 秒（同一台机器平常是 1.4～2.9 秒），`first-frame` **68.4 秒**。
 * - 同一份库上量过的同步块：值修订盘点 `count(*)` 174 万行 **9.6 秒**；0xrouter 标准行回填
 *   7019 条观测 → 4089 行 **12.9 秒**。两者都落在首帧之前。
 * - 会话里已有的 `waitForRendererFirstFrame` 只接在 0xrouter 采集上：首帧没画出来，它就按
 *   20 秒超时**放行**，那笔 12.9 秒的回填于是又跑在首帧之前——「等首帧」变成了「等 20 秒」。
 *
 * 所以顺序要反过来：**先把窗口画出来，再跑迁移**。等待必须有上界（渲染失败也要继续启动），
 * 延迟必须写清理由（首帧之后主进程还有挂载、IPC 订阅、一轮广播；2 秒足够错开，且远小于任何
 * 采集周期）。延迟不是「不跑」：迁移一条不少，只是晚 2 秒。
 *
 * 反向判据：去掉这道门（直接调 `task`），首帧前就会看到迁移的日志与写库——用例里钉住这一条。
 */
export const startupDeferralPolicy = Object.freeze({
  /** 首帧之后主进程还要挂载、订阅 IPC、广播一轮；2 秒足够错开，也远小于采集周期（30 分钟）。 */
  delayMs: 2_000
})

/** 与 `waitForRendererFirstFrame` 的返回一致：等到 or 超时放行，两种都要照跑。 */
export type StartupDeferralOutcome = 'reached' | 'timeout'

export type StartupDeferralInput = Readonly<{
  waitForFirstFrame: () => Promise<StartupDeferralOutcome>
  /** 首帧之后还要等多久；默认 `startupDeferralPolicy.delayMs`。 */
  delayMs?: number
  task: () => void | Promise<void>
  /** 等到了还是超时，以及等了多久——写日志用，判据不看它。 */
  onOutcome?: (outcome: StartupDeferralOutcome, waitedMs: number) => void
  /** 任务抛错：不影响启动链（调用方本来就要吞错），也不阻止后面的门。 */
  onError?: (error: unknown) => void
  now?: () => number
  /** 用例注入假时钟；不传用 `setTimeout`。 */
  schedule?: (delayMs: number, run: () => void) => void
}>

/**
 * 排一次「首帧后执行」。**同步返回**，绝不 await——调用方不许被后台工作拖住。
 * 任务最多执行一次；等待失败（wait 抛错）按超时处理，照跑。
 */
export function deferUntilAfterFirstFrame(input: StartupDeferralInput): void {
  const now = input.now ?? Date.now
  const started = now()
  const delayMs = Number.isFinite(input.delayMs) && (input.delayMs ?? 0) >= 0
    ? input.delayMs!
    : startupDeferralPolicy.delayMs
  const delay = (ms: number): Promise<void> => new Promise<void>((resolve) => {
    if (input.schedule !== undefined) input.schedule(ms, resolve)
    else setTimeout(resolve, ms)
  })

  void (async () => {
    let outcome: StartupDeferralOutcome = 'timeout'
    try {
      const awaited = await input.waitForFirstFrame()
      outcome = awaited === 'reached' ? 'reached' : 'timeout'
    } catch {
      outcome = 'timeout'
    }
    try {
      input.onOutcome?.(outcome, now() - started)
    } catch { /* 观测口不许影响任务本身 */ }
    await delay(delayMs)
    try {
      await input.task()
    } catch (error) {
      try {
        input.onError?.(error)
      } catch { /* 同上 */ }
    }
  })()
}
