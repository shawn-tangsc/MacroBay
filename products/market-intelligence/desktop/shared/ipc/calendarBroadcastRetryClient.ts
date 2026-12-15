import { MARKET_ANALYSIS_IPC_METHODS } from '../../../contracts/marketAnalysisIpcContracts'

/**
 * 复盘区「再试一次」的渲染层端口（用户 2026-12-10）。
 *
 * 只一个动作：把某一批（发布时刻 + 手动/自动）再发一次，回**主进程给的真实结果**。
 * 主进程落库、提交、判交付都在那一侧一处完成；这里不拼行、不写日志、不缓存。
 *
 * 读不到/被拒一律抛给调用方——界面据此把那一行变回可点（「没重试成」不许画成「已重试」）。
 */
export type CalendarBroadcastRetryOutcome =
  | Readonly<{ state: 'queued'; attempt: number }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export const calendarBroadcastRetryClient = Object.freeze({
  async retry(target: Readonly<{ scheduledAt: string; triggerMode: 'manual' | 'auto' }>): Promise<CalendarBroadcastRetryOutcome> {
    const products = typeof window === 'undefined' ? undefined : window.platform?.products
    if (products === undefined || typeof products.invoke !== 'function') throw new Error('product-ipc-missing')
    const raw = await products.invoke('market-intelligence', MARKET_ANALYSIS_IPC_METHODS.retryCalendarBroadcast, target)
    return normalise(raw)
  }
})

function normalise(raw: unknown): CalendarBroadcastRetryOutcome {
  if (raw !== null && typeof raw === 'object') {
    const value = raw as Record<string, unknown>
    if (value.state === 'queued' && typeof value.attempt === 'number' && Number.isInteger(value.attempt)) {
      return Object.freeze({ state: 'queued', attempt: value.attempt })
    }
    if (value.state === 'unavailable' && typeof value.reasonCode === 'string' && value.reasonCode !== '') {
      return Object.freeze({ state: 'unavailable', reasonCode: value.reasonCode })
    }
  }
  // 形状不认识就别猜：当成没重试成，让读者还能再点一次。
  throw new Error('retry-response-invalid')
}
