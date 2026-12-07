/**
 * 冻结用的 asOf：带「触发条目」的运行，不许用**早于那条新闻自己可见时刻**的时刻去冻结。
 *
 * 2026-12-07 真库那两条 `signal-freeze-job-failed-permanent` 就是这件事：账本里信号的
 * `observedAt` 是 02:09:32 / 02:11:31，而条目的 `detectedAt` 是 02:10:25 / 02:20:31。信号的时刻
 * 来自判定（评分早于条目落库），条目的时刻来自采集——**前者比后者早，结构上必然发生**，不是偶发。
 *
 * 拿一个「早于新闻出现」的时刻去冻结「要引用这条新闻」的事实，`visibleAt <= asOf` 永远不过；
 * 修的是取 asOf 的这一处，不是那个异常分支。
 *
 * 三条边界：
 * - 没有触发条目（盘口、日历、按组重跑）→ 一个字不动；
 * - 条目时刻读不出来 → **不抬升**。造一个更晚的时刻会把真原因盖掉，宁可让下游按「建不出证据」
 *   的具名原因说清楚；
 * - 请求的 asOf 本身不规范 → 不抬升，交给下游照旧拒绝（这里不替它做格式决定）。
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
