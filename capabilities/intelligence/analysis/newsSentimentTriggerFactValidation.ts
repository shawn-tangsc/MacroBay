import {
  analysisValidationRules,
  type AnalysisNewsAnchor,
  type AnalysisRuleNotApplicable
} from '@platform/ai/analysis-run'

/**
 * 舆情档的触发新闻判据（R44）。
 *
 * 「这次分析是因为哪一条新闻跑的」由编排器从触发账本读出来（`change_hash` = `story:<日>:<条目>`），
 * 这里只做一件事：看输出有没有**引用那条新闻的事实**。判据只读结构化引用——不扫正文、不建词表。
 *
 * 三种结论都有名字：
 * - `cited`：论证区引用了那条新闻的条目证据引用；
 * - `missing`：快照里有这条新闻的事实，输出一个都没引用（detail 点名是哪一条）；
 * - `not-applicable`：不是舆情档 / 没给锚点 / 锚点缺席 / 快照里没有这条新闻的事实——每条给具名原因。
 *
 * 「论证区」不算 `knownFacts`（那是登记）也不算顶层 `evidenceRefs`（那是清单）：同一原则见
 * `missingTriggerFocus` 与市场状态档。
 */

export type NewsSentimentTriggerFactVerdict =
  | Readonly<{ kind: 'cited' }>
  | Readonly<{ kind: 'missing'; itemId: string }>
  | Readonly<{ kind: 'not-applicable'; note: AnalysisRuleNotApplicable }>

export function newsSentimentTriggerFactVerdict(
  output: Readonly<{
    transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    marketReaction: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
    directions: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
    nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  }>,
  facts: readonly Readonly<{ evidenceRefId: string | null }>[],
  trigger: Readonly<{ moduleId?: string | null; triggerKey: string; newsAnchor?: AnalysisNewsAnchor }> | undefined
): NewsSentimentTriggerFactVerdict {
  // 别的线不受这条规则约束；没有触发来源（老运行）也不判。
  if (!trigger || trigger.moduleId !== 'news-sentiment') return { kind: 'cited' }
  const rule = analysisValidationRules.newsSentimentTriggerFact
  const anchor = trigger.newsAnchor
  // 编排器没给锚点（装配缺口）：说出来，不猜也用「不适用」蒙过去。
  if (anchor === undefined) return { kind: 'not-applicable', note: { rule, reasonCode: 'news-sentiment-anchor-not-provided' } }
  // 账本那条在、但取不出条目：不判，写具名原因（不静默）。
  if (anchor.state === 'absent') return { kind: 'not-applicable', note: { rule, reasonCode: anchor.reasonCode } }
  // 新闻事实的证据引用就是条目 id 本身（`evidenceSnapshotBuilder` 用 itemId 当引用 id）。
  const { itemId } = anchor
  if (!facts.some(fact => fact.evidenceRefId === itemId)) {
    // 快照里没有这条新闻的事实：不能拿「没引用」当模型的问题——缺少与读不到是两件事。
    return { kind: 'not-applicable', note: { rule, reasonCode: 'news-sentiment-anchor-fact-absent' } }
  }
  const cited = new Set<string>([
    ...output.transmissionHypotheses.flatMap(claim => claim.evidenceRefIds),
    ...output.marketReaction.flatMap(claim => claim.evidenceRefIds),
    ...output.supportingEvidence.map(claim => claim.evidenceRefId),
    ...output.counterEvidence.map(claim => claim.evidenceRefId),
    ...output.directions.flatMap(entry => entry.evidenceRefIds),
    ...output.nextCatalysts.flatMap(claim => claim.evidenceRefIds)
  ])
  return cited.has(itemId) ? { kind: 'cited' } : { kind: 'missing', itemId }
}
