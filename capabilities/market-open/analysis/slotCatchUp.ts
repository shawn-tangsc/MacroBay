import { slotForTriggerKey, type AnalysisSessionSlot } from '@capabilities/shared-contracts'

import { slotInstantAtOrBefore } from '../jobs/sessionSlotCoverage'

/**
 * 这一跑服务的是哪个开盘、以及是不是迟到补跑。**判据只有这一份**。
 *
 * 时间轴那一行（产品 `triggerStatusProjection` 的 `withSlotOpen`）与殿上那一行的 `lateCatchUp`
 * （产品 `workLogReader`）都调它：两处各写一遍，读者就会在同一件事上看到两种说法。
 *
 * **可见判据**（产品经理 2026-12-15 拍）：开跑晚于开盘就算迟到补跑，秒级抖动按 60 秒容忍；
 * 两小时的覆盖窗只留在调度里决定「这一场还补不补」，不上屏、不做可见判据。
 *
 * 读不出开盘时刻就返回 `undefined`——**不返回 `false`**：那会把「算不出」说成「准时」。
 */
const visibleSlotLatenessToleranceMs = 60_000

/** 同一判据的按场次入口：殿行只存了 `session`，不必把触发键拼回来再解析一遍。 */
export function sessionSlotCatchUpOf(
  slot: AnalysisSessionSlot,
  queuedAt: string,
  timeZone: string
): Readonly<{ slotOpenAt: string; slotDelayed: boolean }> | undefined {
  const open = slotInstantAtOrBefore(slot, new Date(queuedAt), timeZone)
  if (!open) return undefined
  return {
    slotOpenAt: open,
    slotDelayed: Date.parse(queuedAt) - Date.parse(open) >= visibleSlotLatenessToleranceMs
  }
}

export function slotCatchUpOf(
  triggerKey: string,
  queuedAt: string,
  timeZone: string
): Readonly<{ slotOpenAt: string; slotDelayed: boolean }> | undefined {
  const slot = slotForTriggerKey(triggerKey)
  if (!slot) return undefined
  return sessionSlotCatchUpOf(slot, queuedAt, timeZone)
}
