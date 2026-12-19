/**
 * 搬迁转发壳（A1 funds-ledger）：实现本体在 `capabilities/funds-ledger/analysis/capitalStablecoinSignal.ts`。
 *
 * 稳定币信号 producer 的判定/组装已随 A1 归能力包；产品侧旧路径只转发。C8 删旧时删本文件。
 */
export {
  buildCapitalStablecoinSignals,
  capitalRuleWindowDays,
  capitalStablecoinSignalPolicy,
  capitalStablecoinUnavailableSignals,
  createCapitalStablecoinSignalQuery,
  type CapitalSignalRuleId,
  type CapitalStablecoinRule
} from '@capabilities/funds-ledger'
