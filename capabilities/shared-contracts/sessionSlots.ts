/**
 * 三个开盘场次的闭集与触发键形状：`schedule.<slot>.open`。
 *
 * 这里是跨能力共享的**形状**（场次枚举 + 键的拼/拆）；「几点开、覆盖窗多久、补跑补多深」
 * 是定时盘口能力自己的节奏，不在这里。
 */
export const analysisSessionSlots = Object.freeze(['asia', 'europe', 'us'] as const)
export type AnalysisSessionSlot = typeof analysisSessionSlots[number]

export const sessionSlotTriggerKeyPrefix = 'schedule.' as const

/** The trigger key the ledger records for one slot's delivery. */
export function triggerKeyForSlot(slot: AnalysisSessionSlot): string {
  return `${sessionSlotTriggerKeyPrefix}${slot}.open`
}

/** The slot a trigger key belongs to, or null when the key is not a slot key. */
export function slotForTriggerKey(triggerKey: string): AnalysisSessionSlot | null {
  const match = new RegExp(`^${sessionSlotTriggerKeyPrefix}([a-z]+)\\.open$`).exec(triggerKey)
  const slot = match?.[1]
  return slot && (analysisSessionSlots as readonly string[]).includes(slot) ? slot as AnalysisSessionSlot : null
}

export function isScheduledSlotTriggerKey(triggerKey: string): boolean {
  return slotForTriggerKey(triggerKey) !== null
}
