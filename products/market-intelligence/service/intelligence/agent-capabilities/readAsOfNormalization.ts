/**
 * 工具面（`get_daily_pulse`、`get_*_snapshot` 这几条只读能力）对外声明的是「任意 RFC3339
 * `date-time`」——`2026-12-13T14:11:25+08:00` 完全合法，模型也正是这么传的。
 *
 * 但下面每一个读口要求的是**规范 UTC 毫秒形式**（`...T14:11:25.000Z`）：
 * 恐惧贪婪、资金费率、资金面快照、ETF 当前状态、资金费率库都在入口先跑一遍
 * `isCanonical*Time`，格式不对就直接回 `unavailable`。
 *
 * 此前这一层只做 `Date.parse` 校验就原样往下传，于是：
 * - 合法的 `+08:00` 写法被各读口判成「读不到」，六行读数一起变成 `query-failed`；
 * - ETF 两行接着被资金面那次失败连坐成 `capital-gate`，而 ETF 自己的数据就在库里。
 *
 * 2026-12-13 用户贴的那张「daily_pulse 六行全缺」就是这条链。规范化只放这一处：
 * 任何只读能力拿到 `asOf` 都先过它，再交给读口。
 */
export function canonicalAsOfOf(input: unknown): string | undefined {
  const raw = (input as { asOf?: unknown } | null)?.asOf
  if (typeof raw !== 'string') return undefined
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined
}
