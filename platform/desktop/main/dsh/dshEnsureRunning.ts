/**
 * Owner: platform/desktop/main/dsh。
 *
 * **按需拉起 DSH**（用户 2026-12-05 00:5x：不该要求每次启动应用都去点开「AI（直连）」）。
 *
 * 现状是懒启动：只有渲染层打开那一屏（`bypassEmbedHost.attach()`）才 `process.start()`。
 * 而日报生成要走 DSH 端口——用户不点那一屏，端口就拿不到地址，日报永远 `dsh-unavailable`。
 * 这把「打开一个页面」变成了业务前提，不可接受。
 *
 * 这里给端口一个 `resolveUrl`：**每次真要用 DSH 之前**问一次，内部走 `bypassEmbedProcess.start()`。
 * 幂等性由 `start()` 自己保证（ready 直接返回、起中返回同一个 promise），所以这里**不缓存**——
 * 缓存会把「进程崩了之后重启」这条也一起缓存掉。
 *
 * 三条边界：
 * 1. **只在需要时拉起**（日报生成、自检、频道应答各自在用之前调），不改成「应用启动就拉子进程」；
 *    「本地优先、不做多余的事」是既有口径。
 * 2. **起不来就具名失败**：返回 `undefined`，端口按 `dsh-unavailable` 处理并走已落的通知分层
 *    （系统级、同日同码只一条），**不静默退回旧链路**。
 * 3. 页面仍是消费者之一：它 attach 时复用同一个已启动进程，不再唯一启动者。
 */
export type DshProcessState = Readonly<{ status: 'idle' | 'starting' | 'ready' | 'failed'; url?: string; reason?: string }>

export type DshEnsureRunning = () => Promise<string | undefined>

/**
 * 把 `process.start()` 包成端口要的 `resolveUrl`。
 *
 * `start` 必须是幂等入口（`bypassEmbedProcess.start()` 就是）——这里每次调用都会问它一次，
 * 不会重复拉进程；也不要在这里缓存 url：进程重启后 url（端口）会变。
 */
export function createDshEnsureRunning(deps: Readonly<{
  start: () => Promise<DshProcessState>
  onUnavailable?: (reason: string) => void
}>): DshEnsureRunning {
  return async () => {
    let state: DshProcessState
    try {
      state = await deps.start()
    } catch (error) {
      deps.onUnavailable?.(error instanceof Error ? error.message : String(error))
      return undefined
    }
    if (state.status === 'ready' && typeof state.url === 'string' && state.url !== '') return state.url
    deps.onUnavailable?.(state.status === 'failed' ? (state.reason ?? 'start-failed') : state.status)
    return undefined
  }
}
