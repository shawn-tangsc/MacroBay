/**
 * 信号账本 `change_hash` 的派生后缀（同一触发键的失败退避行 / 唤起冷却行）。
 *
 * 写入侧（`signalAnalysisRequest.ts`）与读取侧（新闻自动分析状态读口）必须共用这一份，
 * 否则读侧漏认一种后缀时，有具名原因的账本行会被显示成「原因没记录」。
 */
export const signalLedgerBackoffSuffix = '#backoff'
export const signalLedgerCooldownSuffix = '#cooldown'
export const signalLedgerKeySuffixes: readonly string[] = Object.freeze([
  signalLedgerBackoffSuffix,
  signalLedgerCooldownSuffix
])

/** 一条归并键/条目键在账本里可能出现的全部写法：[原键, 原键#backoff, 原键#cooldown]。 */
export function signalLedgerKeyVariants(key: string): readonly string[] {
  return [key, ...signalLedgerKeySuffixes.map((suffix) => `${key}${suffix}`)]
}
