import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { AnalysisChange } from '../analysis/eventGroupService'
import { hashMarketAnalysisJson } from '../analysis/analysisHash'
import {
  decideItemTriggerSeverity, isNewsSeveritySource, readLatestNewsSentiment
} from '../analysis/analysisItemSeverity'
import { readString, resolveItemDomain, safeJson } from './analysisRuntimePayload'

/**
 * 一条情报 → 一次「变化」的解析。
 *
 * 从 `registerMarketAnalysisRuntime` 抽出来的原因只有体积（那个文件越过 500 行硬线）：这里没有
 * 运行状态机、没有作业注册，只有「载荷里的条目 → AnalysisChange」这一件事，单独读得懂也单独测得动。
 *
 * R39：新闻条目不产 `triggeredItemId`，但仍要把 `newsItem` 报给调用方——旧队列里的自动新闻作业
 * 要在建组之前止步。
 *
 * **回去的路只有四条，每条都说得清**（#11）：
 * - `change`：进分析；
 * - `await-verdict`：新闻判定还没落地，等下一跳（不决定、不写账本）；
 * - `undecidable`：**决定了「不分析」并给出理由码**——认不出数据域就是这一条，日志里带着码；
 * - `not-an-item`：根本找不到这条情报，属于调用方传错了，不属于「被拒绝」。
 *
 * 第五种「什么都不返回」正是这次要消灭的：市场状态 / 恐惧贪婪 / TVL 因此连着九天连一条记录都没有。
 */
export type ChangeResolution =
  | Readonly<{ state: 'change'; change: AnalysisChange; newsItem: boolean }>
  | Readonly<{ state: 'await-verdict' }>
  | Readonly<{ state: 'not-an-item' }>
  /** 决定了不分析。`reasonCode` 是闭集里的串，日志与读者那一侧都读它。 */
  | Readonly<{ state: 'undecidable'; reasonCode: 'item-domain-unmapped'; detail: Readonly<{ dataDomain?: string; sourceId: string; itemId: string }> }>

export function createAnalysisChangeResolver(deps: Readonly<{
  pipeline: Pick<IntelligencePipeline, 'listItems' | 'listRevisions'>
  latestNewsSentiment?: Parameters<typeof readLatestNewsSentiment>[0]
  now: () => string
  /** 拒绝要留痕：日志是这一层唯一能落的地方（账本按事件组记，而判定阶段还没有组）。 */
  log?: (entry: Readonly<{ level: 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
}>): (payload: unknown) => Promise<ChangeResolution> {
  return async (payload) => {
  const itemId = readString(payload, 'changeId') ?? readString(payload, 'eventRef')
  const item = itemId ? deps.pipeline.listItems().find(candidate => candidate.itemId === itemId || candidate.clusterId === itemId) : undefined
  if (!item) return { state: 'not-an-item' }
  const labels = safeJson(item.processingLabelsJson)
  const previousRevision = deps.pipeline.listRevisions()
    .filter(revision => revision.itemId === item.itemId)
    .sort((left, right) => left.detectedAt.localeCompare(right.detectedAt))
    .at(-2)
  const resolved = resolveItemDomain(labels.dataDomain, item.sourceId)
  // 认不出域：**明确拒绝并留痕**，不建组、不排运行，也不猜成别的域——猜就是 #125 那条静默丢弃。
  if (!resolved.ok) {
    const detail = {
      ...(resolved.dataDomain === undefined ? {} : { dataDomain: resolved.dataDomain }),
      sourceId: item.sourceId,
      itemId: item.itemId
    }
    deps.log?.({
      level: 'warn',
      message: 'Market analysis item refused',
      metadata: { reasonCode: resolved.reasonCode, ...detail }
    })
    return { state: 'undecidable', reasonCode: resolved.reasonCode, detail }
  }
  const domain = resolved.domain
  const verdict = isNewsSeveritySource(item.sourceId) ? readLatestNewsSentiment(deps.latestNewsSentiment, item.itemId, deps.now()) : undefined
  // 新闻还没判定时这里不决定、也不写账本行——理由见 `decideItemTriggerSeverity`。
  const decision = decideItemTriggerSeverity(item, verdict)
  if (decision.decision === 'await-verdict') return { state: 'await-verdict' }
  const severity = decision.severity
  // 主触发：只有新闻类来源才写指针（R37 §1.1）。别用 itemTriggerKeys 判——那两个键里还有一个是
  // 日历发布，按它判会把日历触发的运行也写成「被一条新闻触发」。
  // R39：新闻条目不再产触发指针——按条解读只由读者手动发起。这里仍要把「这是新闻」报给
  // `groupChange`，让旧队列里的自动新闻作业在**建组之前**止步（不写组、不写账本、不排冻结）。
  const newsItem = isNewsSeveritySource(item.sourceId)
  return { state: 'change', newsItem, change: {
    changeId: item.itemId,
    domain,
    eventRef: item.itemId,
    subject: item.title,
    severity,
    changedFields: ['item'],
    previousHash: previousRevision ? hashMarketAnalysisJson({ itemId: item.itemId, title: previousRevision.title ?? null, summary: previousRevision.summary ?? null, publishedAt: previousRevision.publishedAt ?? null }) : null,
    nextHash: hashMarketAnalysisJson({ itemId: item.itemId, title: item.title, summary: item.summary ?? null, publishedAt: item.publishedAt ?? null }),
    observedAt: item.detectedAt,
    publishedAt: item.publishedAt ?? null,
    confirmed: item.sourceTrust === 'high' && Boolean(item.publishedAt),
    sourceCount: 1,
    marketMove15mPct: null,
    fundingDeltaPctPoints: null,
    sourceKind: item.sourceTrust === 'high' ? 'official' : 'proxy',
    comparability: 'comparable',
    groupType: domain === 'macro' ? 'macro' : domain === 'capital' ? 'capital' : domain === 'funding' ? 'funding' : domain === 'cross-asset' ? 'cross-asset' : 'sentiment'
  } }

  }
}
