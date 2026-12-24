/**
 * 首屏读落定的可等待信号（2026-12-25）。
 *
 * 与 `rendererFirstFrame.ts` 同一条通道、同一种判法：渲染层自己的 console.warn 打点，主进程从
 * `rendererProcessDiagnostics` 的 console-message 事件里读到，只认结构化字段（`marker` + `phase`）。
 *
 * 为什么在首帧之外还要这个信号（2026-12-24 21:05 启动实测）：首帧 34.601 → 看板挂载 36.722 →
 * 主进程 37.773 起同步跑启动迁移 1037ms → 主进程侧首个 ust-rates 读直到 44.762 才进来。首帧只
 * 说明界面画出来了，看板卡片的首轮读要等挂载后才发出；「首帧 + 2 秒」这个延迟恰好落在挂载与
 * 首读之间。等一等「第一张卡的首轮读已经落定」（`MI_DASHBOARD_READ_TRACE` 的 `read-settle`）
 * 再跑重活，就不和读者等着的那一读抢主线程。
 *
 * 边界：一定有上界（看板没开、渲染失败、打点被删时照常放行）；不阻塞启动链；首读成功或失败
 * 都算落定（read-settle 是终点行，带 ok:false 的也算）。
 */
export type RendererFirstReadState = 'reached' | 'timeout'

const DASHBOARD_READ_MARKER = 'MI_DASHBOARD_READ_TRACE'

let reached = false
const waiters = new Set<(state: RendererFirstReadState) => void>()

/** 这条 console 消息是不是看板某张卡的首轮读落定。判结构化字段，不匹配整句文本。 */
export function isRendererDashboardReadSettledMessage(message: string): boolean {
  if (!message.includes(DASHBOARD_READ_MARKER)) return false
  const payloadStart = message.indexOf('{')
  if (payloadStart < 0) return false
  try {
    const payload: unknown = JSON.parse(message.slice(payloadStart))
    if (typeof payload !== 'object' || payload === null) return false
    const record = payload as { marker?: unknown; phase?: unknown }
    return record.marker === DASHBOARD_READ_MARKER && record.phase === 'read-settle'
  } catch {
    return false
  }
}

/** 首屏读已落定：唤醒所有等待者。重复调用无副作用。 */
export function markRendererFirstReadSettled(): void {
  if (reached) return
  reached = true
  for (const resolve of [...waiters]) resolve('reached')
  waiters.clear()
}

/** 等首屏读落定，最多 `timeoutMs`；超时按「不再等」继续，不是错误。 */
export function waitForRendererFirstRead(input: Readonly<{ timeoutMs: number }>): Promise<RendererFirstReadState> {
  if (reached) return Promise.resolve('reached')
  const timeoutMs = Number.isFinite(input.timeoutMs) && input.timeoutMs >= 0 ? input.timeoutMs : 0
  return new Promise<RendererFirstReadState>((resolve) => {
    let settled = false
    const finish = (state: RendererFirstReadState): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      waiters.delete(finish)
      resolve(state)
    }
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    timer.unref?.()
    waiters.add(finish)
  })
}

/** 用例隔离：进程内只该有一个首屏读信号。 */
export function resetRendererFirstReadForTests(): void {
  reached = false
  waiters.clear()
}
