/**
 * 信号账本 `change_hash` 的派生后缀（同一触发键的失败退避行 / 唤起冷却行 / 超批拒绝行 / 补跑行）。
 *
 * 写入侧（`signalAnalysisRequest.ts`）与读取侧（新闻自动分析状态读口、判定读口）必须共用这一份，
 * 否则读侧漏认一种后缀时，有具名原因的账本行会被显示成「原因没记录」或查不到判定
 * （`sentiment-no-judgment`）。
 */
export const signalLedgerBackoffSuffix = '#backoff'
export const signalLedgerCooldownSuffix = '#cooldown'
export const signalLedgerBatchRefusedSuffix = '#batch-refused'
export const signalLedgerRetrySuffix = ':retry1'
export const signalLedgerKeySuffixes: readonly string[] = Object.freeze([
  signalLedgerBackoffSuffix,
  signalLedgerCooldownSuffix,
  signalLedgerBatchRefusedSuffix,
  signalLedgerRetrySuffix
])

/** 一条归并键/条目键在账本里可能出现的全部写法：原键 + 各派生后缀。 */
export function signalLedgerKeyVariants(key: string): readonly string[] {
  return [key, ...signalLedgerKeySuffixes.map((suffix) => `${key}${suffix}`)]
}

/**
 * 账本行 `change_hash` 的基底键：剥掉尾部的 `#backoff`/`#cooldown`/`#batch-refused` 与
 * `:retry<digits>`（只剥尾部，循环到稳定）；空串原样返回。读取侧先剥再判 `item:`/取 storyKey。
 */
export function signalLedgerBaseKey(changeHash: string): string {
  let key = changeHash
  for (;;) {
    let next = key
    for (const suffix of [signalLedgerBackoffSuffix, signalLedgerCooldownSuffix, signalLedgerBatchRefusedSuffix]) {
      if (next.endsWith(suffix)) next = next.slice(0, -suffix.length)
    }
    next = next.replace(/:retry\d+$/u, '')
    if (next === key) return key
    key = next
  }
}
