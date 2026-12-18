/**
 * 搬迁转发壳（W1 funds-ledger）：实现本体在 `capabilities/funds-ledger/etf/etfSourceMerge.ts`。
 *
 * 消费者这一轮一行不改（含 `intelligenceModule*` 四个共享文件的唯一写者约束）；
 * C8 删旧时删本文件。
 */
export { mergeEtfAssetDays, tagEtfSourceRows, etfMergePrecedence, readMergedEtfRows } from '@capabilities/funds-ledger'
export type { EtfSourceRows, EtfMergedWindow } from '@capabilities/funds-ledger'
