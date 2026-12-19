/**
 * 冻结用的 asOf：带触发条目的运行，不许用早于那条条目可见时刻的时刻去冻结。
 *
 * 三条边界：
 * - 没有触发条目 → 一个字不动；
 * - 条目时刻读不出来 → 不抬升，宁可让下游按具名原因说清楚；
 * - 请求的 asOf 本身不规范 → 不抬升，交给下游照旧拒绝。
 */
export function freezeAsOfForTriggeredItem(
  requestedAsOf: string,
  triggeredItem: Readonly<{ detectedAt: string }> | undefined
): string {
  if (triggeredItem === undefined) return requestedAsOf
  const requested = Date.parse(requestedAsOf)
  const visibleAt = Date.parse(triggeredItem.detectedAt)
  if (!Number.isFinite(requested) || !Number.isFinite(visibleAt) || visibleAt <= requested) return requestedAsOf
  return new Date(visibleAt).toISOString()
}
