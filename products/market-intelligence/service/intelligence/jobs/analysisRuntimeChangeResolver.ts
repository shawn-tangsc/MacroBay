import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { AnalysisChange } from '../analysis/eventGroupService'
import { hashMarketAnalysisJson } from '../analysis/analysisHash'
import {
  decideItemTriggerSeverity, isNewsSeveritySource, readLatestNewsSentiment
} from '../analysis/analysisItemSeverity'
import { readString, resolveItemDomain, safeJson } from './analysisRuntimePayload'
import type { PersistedNewsItemRead, PersistedNewsItemReader } from '../store/persistedNewsItemReader'

/**
 * 这次解析是替谁问的。
 *
 * **按条解读（`news`）与市场分析（`market`）对同一个字段要的答案不一样**：读者点一条新闻的
 * 「AI 解读」，问的是「这一条讲了什么」；市场分析问的是「这个数据域够不够格进快照」。新闻来源的
 * 数据域登记成 `crypto-market`（与市场状态、TVL 同类），按数据域判就永远判不出来——准入过了、
 * 建组却建不出来，界面只能报「内部状态对不上」（2026-12-02 用户那次，一次都没成功过）。
 *
 * 所以意图是**调用方明确声明**的，不从数据里推：市场线不传（默认 `market`），按条解读传 `news`。
 */
export type ChangeIntent = 'market' | 'news'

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
  /**
   * 条目在库里、但**标题没有落库**（v5 之前的行）。
   *
   * 与 `not-an-item` 是两件事：这条新闻确实存在，只是我们没把标题记下来。`subject` 是
   * `changeHash` 与归并键的一段，空着建组会让同一条新闻换一个组；所以宁可在这一层说清
   * 「没有记录」，由调用方翻成读者能懂的那一句。
   */
  | Readonly<{ state: 'item-title-missing' }>
  | Readonly<{ state: 'await-verdict' }>
  | Readonly<{ state: 'not-an-item' }>
  /** 决定了不分析。`reasonCode` 是闭集里的串，日志与读者那一侧都读它。 */
  | Readonly<{ state: 'undecidable'; reasonCode: 'item-domain-unmapped'; detail: Readonly<{ dataDomain?: string; sourceId: string; itemId: string }> }>

export function createAnalysisChangeResolver(deps: Readonly<{
  pipeline: Pick<IntelligencePipeline, 'listItems' | 'listRevisions'>
  /**
   * 按 itemId 读持久化完整条目的读口（架构师 2026-12-02 审）。
   *
   * 给了就**只认它**：内存 Map 只能当缓存，不进判据——先内存、没有再查库等于又长出第二条
   * 判据链，这次修完下次还会漂。没给（headless 与用例）才回落到 `pipeline.listItems()`，
   * 那是装配缺省，不是第二种判断。
   */
  readItem?: PersistedNewsItemReader
  latestNewsSentiment?: Parameters<typeof readLatestNewsSentiment>[0]
  now: () => string
  /** 拒绝要留痕：日志是这一层唯一能落的地方（账本按事件组记，而判定阶段还没有组）。 */
  log?: (entry: Readonly<{ level: 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
}>): (payload: unknown, intent?: ChangeIntent) => Promise<ChangeResolution> {
  /**
   * 取条目：持久化读口优先（生产装配一定给），没给才回落到内存。
   *
   * 回落只发生在**没有装配**的场合；只要给了读口，「内存里没有」就不等于「没有这条新闻」，
   * 那只是「没灌回来」。
   */
  function resolveItem(id: string): PersistedNewsItemRead {
    if (deps.readItem) return deps.readItem.read(id)
    const item = deps.pipeline.listItems().find(candidate => candidate.itemId === id || candidate.clusterId === id)
    if (!item) return { state: 'not-found' }
    return (item.title ?? '').trim().length > 0 ? { state: 'found', item } : { state: 'title-not-recorded', item }
  }

  return async (payload, intent = 'market') => {
  const itemId = readString(payload, 'changeId') ?? readString(payload, 'eventRef')
  const lookup = itemId ? resolveItem(itemId) : { state: 'not-found' as const }
  if (lookup.state === 'not-found') return { state: 'not-an-item' }
  if (lookup.state === 'title-not-recorded') return { state: 'item-title-missing' }
  const item = lookup.item
  const labels = safeJson(item.processingLabelsJson)
  const previousRevision = deps.pipeline.listRevisions()
    .filter(revision => revision.itemId === item.itemId)
    .sort((left, right) => left.detectedAt.localeCompare(right.detectedAt))
    .at(-2)
  // 新闻条目的域由**来源**决定，不由 `dataDomain` 猜：按条解读问的是「这一条讲了什么」，
  // 而新闻的数据域（`crypto-market`）与市场状态、TVL 同类，按域判必然落空。
  // 判据与准入同一把尺子（`isNewsSeveritySource`）——两处用两个谓词，正是「准入过了、建组建不出来」
  // 那种组合的来源。域映射表一个字不动：那张表是「crypto-market 不许硬塞进某个域」的守卫。
  const resolved = intent === 'news' && isNewsSeveritySource(item.sourceId)
    ? { ok: true as const, domain: 'sentiment' as const }
    : resolveItemDomain(labels.dataDomain, item.sourceId)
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
