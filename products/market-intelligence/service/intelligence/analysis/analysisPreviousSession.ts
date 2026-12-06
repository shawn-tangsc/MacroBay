/**
 * 「上一个盘口怎么走的」——用**上一次盘口运行自己的快照读数**回答（用户 2026-12-06）。
 *
 * 快照里没有「分时段历史」，但每一次盘口运行都留下了它当时的读数（`asOf` + facts）。
 * 拿上一次那盘的关键读数与这一盘的并排，模型才能说「亚盘期间 BTC 怎么走」；
 * **算不出来就没有**（返回 undefined），调用方写缺口，不许编。
 *
 * 只挑能跨时间比较的读数（价格收益、相对强弱、持仓变化、费率、情绪），不带当日流量类
 * （ETF 净流/稳定币）——它们是当日累计，不是「这一盘期间」的变化。
 */
export type PreviousSessionReading = Readonly<{ metric: string; value: string | number | null; unit: string | null; observedAt: string | null }>

export type PreviousSession = Readonly<{
  triggerKey: string
  asOf: string
  readings: readonly PreviousSessionReading[]
}>

const COMPARABLE_METRICS: ReadonlySet<string> = new Set([
  'price-return-2h', 'price-return-24h', 'price-return-3d', 'relative-return-2h',
  'open-interest-change-24h-pct', 'open-interest-notional-usd', 'funding-rate-percent', 'fear-greed-index'
])

type RunLike = Readonly<{ id: string; triggerKey: string; status: string; snapshotId: string; queuedAt: string }>
type SnapshotLike = Readonly<{
  asOf: string
  facts: readonly Readonly<{ metric: string; value: unknown; unit: string | null; observedAt: string | null }>[]
}>

const isOpenTrigger = (triggerKey: string): boolean =>
  triggerKey === 'schedule.asia.open' || triggerKey === 'schedule.europe.open' || triggerKey === 'schedule.us.open'

export function previousSessionOf(
  current: Readonly<{ id: string; triggerKey: string; queuedAt: string }>,
  runs: readonly RunLike[],
  snapshotOf: (snapshotId: string) => SnapshotLike | undefined
): PreviousSession | undefined {
  if (!isOpenTrigger(current.triggerKey)) return undefined
  const earlier = runs
    .filter(run => run.id !== current.id && isOpenTrigger(run.triggerKey) && run.status === 'succeeded')
    .filter(run => run.queuedAt < current.queuedAt)
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))[0]
  if (earlier === undefined) return undefined
  const snapshot = snapshotOf(earlier.snapshotId)
  if (snapshot === undefined) return undefined
  const readings = snapshot.facts
    .filter(fact => COMPARABLE_METRICS.has(fact.metric))
    .map(fact => ({ metric: fact.metric, value: typeof fact.value === 'string' || typeof fact.value === 'number' ? fact.value : null, unit: fact.unit, observedAt: fact.observedAt }))
  if (readings.length === 0) return undefined
  return { triggerKey: earlier.triggerKey, asOf: snapshot.asOf, readings }
}
