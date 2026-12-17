import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { WORK_LOG_IPC_METHODS } from '../../../contracts/workLogIpcMethods'
import { currentPostRunSourceReader, type PostRunSourceReader } from '../askbot/postRunSource'

/**
 * 殿的产品只读口（B2）：五个读口（list/detail/activity/statusSummary/completeness）已改走
 * **平台通道** `window.platform.agentHall.*`（B1，平台 `platform/desktop/main/ipc/agentHallIpc.ts`），
 * 产品 IPC 不再注册那几个旧方法名。
 *
 * 这里只剩两件业务只读口：
 *  - 发帖记录（帖子库是产品的账，详情业务页自己调）；
 *  - 值班条（过渡期：平台投影 `agentHall.projection.duty` 已带，页面切走后删）。
 */
export const WORK_LOG_PRODUCT_ID = 'market-intelligence'
export const WORK_LOG_POST_RUN_SOURCE_METHOD = WORK_LOG_IPC_METHODS.postRunSource
export const CHANNEL_DISPATCH_DUTY_METHOD = WORK_LOG_IPC_METHODS.channelDispatchDuty

/** 值班条读口端口：只读，注入平台 ChannelDispatchRunRepository。 */
export type ChannelDispatchDutyPort = Readonly<{
  summaryForDay(input: { timeZone: string; now?: Date }): Readonly<{ today: number; lastAt: string | null; failed: number }>
}>

export function registerWorkLogIpc(
  register: ProductIpcRegistrar,
  duty?: ChannelDispatchDutyPort,
  /** 发帖记录读口（只读，2026-12-12）：不注入就回 unavailable，抽屉说「读不到」，不画成「没有」。 */
  postRunSource?: PostRunSourceReader
): void {
  // 发帖记录（只读）：殿行指回的那一单在帖子库里的正文／留痕／投递尝试。
  // **方法无条件注册**（基线里有它，少一条就是 method-baseline-mismatch）；
  // 端口没注入回 unavailable，`source: null` 才是「帖子库里没有这一单」。
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_POST_RUN_SOURCE_METHOD, async (payload) => {
    const requestKey = typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>).requestKey
      : undefined
    if (typeof requestKey !== 'string' || requestKey.trim() === '') return { state: 'rejected', reasonCode: 'request-invalid' }
    const readSource = postRunSource ?? currentPostRunSourceReader()
    if (readSource === undefined) return { state: 'unavailable', reasonCode: 'post-run-source-unavailable' }
    try {
      return { state: 'available', source: readSource(requestKey) }
    } catch {
      return { state: 'unavailable', reasonCode: 'post-run-source-unreadable' }
    }
  })

  // 值班条（只读 channel_dispatch_runs）：时区由渲染层按读者设置传进来；读不到回 unavailable，渲染层整条不显示。
  // **方法无条件注册**：manifest 基线里有它，少注册一条就是 product-runtime-method-baseline-mismatch。
  register(WORK_LOG_PRODUCT_ID, CHANNEL_DISPATCH_DUTY_METHOD, async (payload) => {
    const timeZone = typeof (payload as { timeZone?: unknown } | null)?.timeZone === 'string'
      ? String((payload as { timeZone: string }).timeZone)
      : ''
    if (timeZone.trim() === '') return { state: 'unavailable', reasonCode: 'timezone-missing' }
    if (duty === undefined) return { state: 'unavailable', reasonCode: 'dispatch-runs-unavailable' }
    try {
      return { state: 'available', duty: duty.summaryForDay({ timeZone }) }
    } catch {
      return { state: 'unavailable', reasonCode: 'dispatch-runs-unavailable' }
    }
  })
}
