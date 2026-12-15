/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * **按需拉起 DSH**（用户 2026-12-05 00:5x：不该要求每次启动应用都去点开「AI（直连）」）。
 *
 * 现状是懒启动：只有渲染层打开那一屏（`bypassEmbedHost.attach()`）才 `process.start()`。
 * 而日报生成要走 DSH 端口——用户不点那一屏，端口就拿不到地址，日报永远 `dsh-unavailable`。
 * 这把「打开一个页面」变成了业务前提，不可接受。
 *
 * 这里给端口一个地址解析口：**每次真要用 DSH 之前**问一次，内部走 `bypassEmbedProcess.start()`。
 * 幂等性由 `start()` 自己保证（ready 直接返回、起中返回同一个 promise），所以这里**不缓存**——
 * 缓存会把「进程崩了之后重启」这条也一起缓存掉。
 *
 * ## 冷启动窗口必须**等**，不是「拿不到」（用户 2026-12-08 05:2x）
 *
 * 真机时序（`app.log`，2026-12-07T21:26Z 那一跑）：
 *
 * ```
 * 21:26:27.8  一条手动分析运行建好，第一问开始
 * 21:26:28.4  bypass.state = starting      ← 进程这时才被拉起来
 * 21:26:30.0  bypass.state = ready
 * ```
 *
 * 旧实现把 `starting` 直接当成「拿不到地址」交回上层：上层于是带着一个还没就绪的进程去发消息，
 * 而发送那一跳当时没有上限 —— 消息永远停在「发送中」，读者在 Harness 里什么也看不到。
 * 现在**在预算内等**，等到 ready 再给地址；预算用尽落 `not-ready`（可重试），
 * 真起不来才落 `unavailable`（系统级）。两种读者动作不同，不许合成一个码。
 *
 * 三条边界：
 * 1. **只在需要时拉起**（日报生成、自检、频道应答各自在用之前调），不改成「应用启动就拉子进程」；
 *    「本地优先、不做多余的事」是既有口径。
 * 2. **起不来就具名失败**：`unavailable`，端口按 `dsh-unavailable` 处理并走已落的通知分层
 *    （系统级、同日同码只一条），**不静默退回旧链路**。
 * 3. 页面仍是消费者之一：它 attach 时复用同一个已启动进程，不再唯一启动者。
 */
export type DshProcessState = Readonly<{ status: 'idle' | 'starting' | 'ready' | 'failed'; url?: string; reason?: string }>

/**
 * 地址解析的三态：`ready` 给地址；`unavailable` 是**起不来**（系统级）；`not-ready` 是**还没起好**
 * （冷启动窗口里等满了预算，可重试、不发系统通知）。
 */
export type DshEnsureOutcome =
  | Readonly<{ state: 'ready'; url: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
  | Readonly<{ state: 'not-ready'; waitedMs: number }>

export type DshEnsureRunning = () => Promise<DshEnsureOutcome>

/** 冷启动等待预算与轮询：真机 spawn→ready 约 2.2 秒，20 秒留给慢机器与首次解包。 */
export const dshReadyPolicy = Object.freeze({ readyTimeoutMs: 20_000, pollMs: 250 })

/**
 * 把 `process.start()` 包成端口要的地址解析口。
 *
 * `start` 必须是幂等入口（`bypassEmbedProcess.start()` 就是）——这里每次调用都会问它一次，
 * 不会重复拉进程；也不要在这里缓存 url：进程重启后 url（端口）会变。
 */
export function createDshEnsureRunning(deps: Readonly<{
  start: () => Promise<DshProcessState>
  onUnavailable?: (reason: string) => void
  /** 冷启动等待预算；测试用。 */
  readyTimeoutMs?: number
  pollMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}>): DshEnsureRunning {
  const readyTimeoutMs = deps.readyTimeoutMs ?? dshReadyPolicy.readyTimeoutMs
  const pollMs = deps.pollMs ?? dshReadyPolicy.pollMs
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))

  return async () => {
    const startedAt = now()
    const deadline = startedAt + readyTimeoutMs
    for (;;) {
      let state: DshProcessState
      try {
        state = await deps.start()
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        deps.onUnavailable?.(reason)
        return { state: 'unavailable', reason }
      }
      if (state.status === 'ready' && typeof state.url === 'string' && state.url !== '') {
        return { state: 'ready', url: state.url }
      }
      if (state.status === 'failed') {
        const reason = state.reason ?? 'start-failed'
        deps.onUnavailable?.(reason)
        return { state: 'unavailable', reason }
      }
      // idle / starting：**等**，不把还在起的进程说成「起不来」。
      if (now() >= deadline) {
        deps.onUnavailable?.('not-ready')
        return { state: 'not-ready', waitedMs: now() - startedAt }
      }
      await sleep(pollMs)
    }
  }
}
