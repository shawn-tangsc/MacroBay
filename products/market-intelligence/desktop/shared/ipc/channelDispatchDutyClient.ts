/**
 * 值班条客户端（用户 2026-12-11）：只调一个只读 IPC 方法，读 `channel_dispatch_runs` 的三个数。
 *
 * 口径：
 *  - 时区由渲染层给（读者设置时区），主进程按它算「今日」自然日；
 *  - 读不到（unavailable）不编数字：调用方据此整条不显示；
 *  - 不轮询、不单独 setState、不进整殿 commit——刷新时机由容器在列表增量时顺带触发。
 */
import type { ProductsInvoke } from './workLogClient'

export type ChannelDispatchDuty = Readonly<{ today: number; lastAt: string | null; failed: number }>

export type ChannelDispatchDutyResult =
  | Readonly<{ state: 'available'; duty: ChannelDispatchDuty }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export const CHANNEL_DISPATCH_DUTY_METHOD = 'intelligence.channelDispatchDuty'
export const WORK_LOG_PRODUCT_ID = 'market-intelligence'

function defaultInvoke(): ProductsInvoke {
  const products = typeof window === 'undefined' ? undefined : window.platform?.products
  return (productId, method, payload) => products!.invoke(productId, method, payload)
}

export function createChannelDispatchDutyClient(
  invoke: ProductsInvoke = defaultInvoke(),
  readTimeZone: () => string = () => Intl.DateTimeFormat().resolvedOptions().timeZone
): { summary: () => Promise<ChannelDispatchDutyResult> } {
  return Object.freeze({
    async summary() {
      try {
        const raw = await invoke(WORK_LOG_PRODUCT_ID, CHANNEL_DISPATCH_DUTY_METHOD, { timeZone: readTimeZone() })
        const envelope = raw as { state?: unknown; duty?: unknown; reasonCode?: unknown } | null
        if (envelope?.state === 'available' && typeof envelope.duty === 'object' && envelope.duty !== null) {
          const duty = envelope.duty as { today?: unknown; lastAt?: unknown; failed?: unknown }
          if (typeof duty.today === 'number' && typeof duty.failed === 'number') {
            return {
              state: 'available',
              duty: {
                today: duty.today,
                failed: duty.failed,
                lastAt: typeof duty.lastAt === 'string' ? duty.lastAt : null
              }
            }
          }
        }
        return { state: 'unavailable', reasonCode: typeof envelope?.reasonCode === 'string' ? envelope.reasonCode : 'dispatch-runs-unavailable' }
      } catch {
        return { state: 'unavailable', reasonCode: 'invoke-failed' }
      }
    }
  })
}
