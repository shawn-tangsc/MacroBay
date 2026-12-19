/**
 * `YYYY-MM-DD`（UTC 日界）→ 该日 00:00Z 的毫秒；格式不对返回 `undefined`。
 *
 * 从产品侧 `cross-asset/closesAtUtcDay.ts` 原样移入平台时间层（2026-12-19）：日界派生只留一处，
 * 产品侧保留同名 re-export 供既有消费者与测试使用。
 */
export function utcDayStartMs(day: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return undefined
  const ms = Date.parse(`${day}T00:00:00.000Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day) ? ms : undefined
}
