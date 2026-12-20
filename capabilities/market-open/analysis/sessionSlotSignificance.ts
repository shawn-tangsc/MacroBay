import { slotDedupeDay } from '../jobs/sessionSlotCoverage'

/**
 * 盘口定时档的显著性去重规则（B4-3 ③：领域规则归回能力包）。
 *
 * 同一个开盘同一天只分析一次：去重键是 `session-slot:<slot>:<UTC 日>`。日界固定 UTC
 * （`slotDedupeDay` 已写明理由：跟机器或设置时区走会在换时区前后算成两个键）；`slot` 由
 * 触发键给出的场次词决定，这里只负责拼键。去重的判定本身在平台
 * `analysisSignificancePolicy`，能力只提供这把键（产品装配把它传给 `sessionSlotChangeHash`）。
 */
export function marketOpenSessionSlotChangeHash(slot: string, now: string): string {
  return `session-slot:${slot}:${slotDedupeDay(now)}`
}
