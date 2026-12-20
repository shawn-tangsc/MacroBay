import type { SignalWithWindow } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import type { SignalAnalysisOutcome } from '../jobs/requestSignalAnalysis'
import { itemIdOfEscalationDedupeKey } from '@capabilities/intelligence'

/**
 * 「这批信号已经入队了」→ 把待升级行标成已处理（用户 2026-12-10：一条升级只入队一次）。
 *
 * 为什么不在生产者那层标：生产只是**读到**这一行，真正入队发生在扫描器之后；先标的话，
 * 入队失败（冻结作业不可用、额度拒绝）那一条就永远不会再被读到——静默丢一条升级。
 *
 * 三条口径写死在这里：
 * - **只标升级信号**：按去重键前缀认（`item:<itemId>`），别的信号一条都不碰；
 * - **失败的入队不标**：`disabled` 与异常两种都不标，下一轮还能重试；
 * - **回调缺失不崩**：装配里没给 store 时只记一句 warn，扫描照常跑完（这条腿缺席不是故障）。
 */
export function markEscalationsHandled(
  deps: Readonly<{
    store: () => Readonly<{ escalations: Readonly<{ markHandled: (itemId: string, at: string) => void }> }> | undefined
    now: () => string
    warn?: (message: string) => void
  }>,
  notice: Readonly<{ signals: readonly SignalWithWindow[]; outcome: Readonly<{ state: SignalAnalysisOutcome['state'] }> }>
): void {
  // disabled = 这个能力关着：一条都没进账本，标了就等于丢掉这次升级。
  if (notice.outcome.state === 'disabled') return
  const itemIds = notice.signals
    .map(entry => itemIdOfEscalationDedupeKey(entry.signal.dedupeKey))
    .filter((itemId): itemId is string => itemId !== undefined)
  if (itemIds.length === 0) return
  const store = deps.store()
  if (store === undefined) {
    deps.warn?.('news-sentiment escalation hand-off skipped: store unavailable')
    return
  }
  const at = deps.now()
  for (const itemId of itemIds) store.escalations.markHandled(itemId, at)
}

/**
 * 装配处只要这一行：给它读 store 的口与时钟，拿回一个可挂进扫描器的回调。
 *
 * 把 warn 收在这里而不是让装配处各写一遍：装配文件贴着 500 行门禁，而且「store 不可用」这句
 * 诊断只该有一处写法。
 */
export function newsSentimentEscalationHandoff(
  resolveStore: Parameters<typeof markEscalationsHandled>[0]['store'],
  now: () => string
): (notice: Parameters<typeof markEscalationsHandled>[1]) => void {
  return (notice) => markEscalationsHandled({
    store: resolveStore,
    now,
    warn: (message) => console.warn(`[signals] ${message}`)
  }, notice)
}
