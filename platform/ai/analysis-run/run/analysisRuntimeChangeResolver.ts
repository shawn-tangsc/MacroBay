import { hashAnalysisJson } from '../freeze/hash'
import type { ItemDomainResolution } from './analysisRuntimePayload'
import { readString, safeJson } from './analysisRuntimePayload'
import type { AnalysisChange } from './eventGroupService'

/**
 * 这次解析是替谁问的。
 *
 * 按条解读（`news`）与市场分析（`market`）对同一个字段要的答案不一样：前者问「这一条讲什么」，
 * 后者问「这个数据域够不够格进快照」。意图由调用方明确声明，不从数据里推。
 */
export type ChangeIntent = 'market' | 'news'

export type ChangeItem = Readonly<{
  itemId: string
  clusterId?: string
  sourceId: string
  title: string
  summary?: string
  publishedAt?: string
  detectedAt: string
  sourceTrust: string
  severityHint?: 'info' | 'warning' | 'critical'
  processingLabelsJson?: string
}>

export type ChangeItemLookup =
  | Readonly<{ state: 'found'; item: ChangeItem }>
  | Readonly<{ state: 'title-not-recorded'; item: ChangeItem }>
  | Readonly<{ state: 'not-found' }>

export type ChangeItemReader = Readonly<{ read: (itemId: string) => ChangeItemLookup }>

export type ChangeRevision = Readonly<{
  itemId: string
  detectedAt: string
  title?: string
  summary?: string
  publishedAt?: string
}>

export type ChangePipeline = Readonly<{
  listItems: () => readonly ChangeItem[]
  listRevisions: () => readonly ChangeRevision[]
}>

export type ChangeSeverity = 'low' | 'medium' | 'high' | 'critical'

export type ChangeSeverityInput = Readonly<{
  sourceId: string
  severityHint?: 'info' | 'warning' | 'critical'
  processingLabelsJson?: string
}>

export type ChangeSeverityDecision =
  | Readonly<{ decision: 'decided'; severity: ChangeSeverity }>
  | Readonly<{ decision: 'await-verdict' }>

/** 严重度高低的判定端口：领域规则归能力/装配，平台只调用。 */
export type ChangeSeverityPort<TVerdict> = Readonly<{
  isNewsSeveritySource: (sourceId: string) => boolean
  decideItemTriggerSeverity: (item: ChangeSeverityInput, verdict?: TVerdict) => ChangeSeverityDecision
  readLatestVerdict: (
    reader: ((itemId: string, asOf: string) => TVerdict | undefined) | undefined,
    itemId: string,
    asOf: string
  ) => TVerdict | undefined
}>

export type ChangeResolution<TChange = AnalysisChange> =
  | Readonly<{ state: 'change'; change: TChange; newsItem: boolean }>
  /**
   * 条目在库里、但**标题没有落库**（v5 之前的行）。
   *
   * 与 `not-an-item` 是两件事：这条新闻确实存在，只是我们没把标题记下来。标题是
   * `changeHash` 与归并键的一段，空着建组会让同一条新闻换一个组；所以宁可在这一层说清
   * 「没有记录」，由调用方翻成读者能懂的那一句。
   */
  | Readonly<{ state: 'item-title-missing' }>
  | Readonly<{ state: 'await-verdict' }>
  | Readonly<{ state: 'not-an-item' }>
  /** 决定了不分析。`reasonCode` 是闭集里的串，日志与读者那一侧都读它。 */
  | Readonly<{ state: 'undecidable'; reasonCode: 'item-domain-unmapped'; detail: Readonly<{ dataDomain?: string; sourceId: string; itemId: string }> }>

export type ChangeResolverDeps<TVerdict, TDomain extends string, TGroupType extends string> = Readonly<{
  pipeline: ChangePipeline
  /**
   * 按 itemId 读持久化完整条目的读口。
   *
   * 给了就**只认它**：内存 Map 只能当缓存，不进判据——先内存、没有再查库等于又长出第二条
   * 判据链。没给（headless 与用例）才回落到 `pipeline.listItems()`。
   */
  readItem?: ChangeItemReader
  latestVerdict?: (itemId: string, asOf: string) => TVerdict | undefined
  now: () => string
  /** 拒绝要留痕：日志是这一层唯一能落的地方（账本按事件组记，而判定阶段还没有组）。 */
  log?: (entry: Readonly<{ level: 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
  /** 域判定（词表与来源兜底规则由装配注入）。 */
  resolveItemDomain: (value: unknown, sourceId: string) => ItemDomainResolution<TDomain>
  /** 按条解读时，新闻条目的域由来源决定；具体是哪个域由装配注入。 */
  newsItemDomain: TDomain
  /** 域 → 事件组类型的映射（领域知识，由装配注入）。 */
  groupTypeOf: (domain: TDomain) => TGroupType
  severity: ChangeSeverityPort<TVerdict>
}>

/**
 * 一条情报 → 一次「变化」的解析。
 *
 * 只有「载荷里的条目 → AnalysisChange」这一件事，不碰运行状态机、不做作业注册。
 * 回去的路只有四条，每条都说得清：
 * - `change`：进分析；
 * - `await-verdict`：新闻判定还没落地，等下一跳（不决定、不写账本）；
 * - `undecidable`：**决定了「不分析」并给出理由码**；
 * - `not-an-item`：根本找不到这条情报，属于调用方传错了。
 *
 * 第五种「什么都不返回」是要消灭的静默路径。
 */
export function createAnalysisChangeResolver<TVerdict, TDomain extends string, TGroupType extends string>(
  deps: ChangeResolverDeps<TVerdict, TDomain, TGroupType>
): (payload: unknown, intent?: ChangeIntent) => Promise<ChangeResolution<AnalysisChange<TDomain, TGroupType>>> {
  function resolveItem(id: string): ChangeItemLookup {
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
    // 按条解读时，新闻条目的域由**来源**决定，不由 dataDomain 猜；判据与准入同一把尺子。
    const resolved = intent === 'news' && deps.severity.isNewsSeveritySource(item.sourceId)
      ? { ok: true as const, domain: deps.newsItemDomain }
      : deps.resolveItemDomain(labels.dataDomain, item.sourceId)
    // 认不出域：**明确拒绝并留痕**，不建组、不排运行，也不猜成别的域。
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
    const verdict = deps.severity.isNewsSeveritySource(item.sourceId)
      ? deps.severity.readLatestVerdict(deps.latestVerdict, item.itemId, deps.now())
      : undefined
    // 新闻判定还没落地时这里不决定、也不写账本行——等下一跳。
    const decision = deps.severity.decideItemTriggerSeverity(item, verdict)
    if (decision.decision === 'await-verdict') return { state: 'await-verdict' }
    const severity = decision.severity
    // 主触发：只有新闻类来源才写指针。这里仍要把「这是新闻」报给调用方，
    // 让旧队列里的自动新闻作业在**建组之前**止步。
    const newsItem = deps.severity.isNewsSeveritySource(item.sourceId)
    return { state: 'change', newsItem, change: {
      changeId: item.itemId,
      domain,
      eventRef: item.itemId,
      subject: item.title,
      severity,
      changedFields: ['item'],
      previousHash: previousRevision ? hashAnalysisJson({ itemId: item.itemId, title: previousRevision.title ?? null, summary: previousRevision.summary ?? null, publishedAt: previousRevision.publishedAt ?? null }) : null,
      nextHash: hashAnalysisJson({ itemId: item.itemId, title: item.title, summary: item.summary ?? null, publishedAt: item.publishedAt ?? null }),
      observedAt: item.detectedAt,
      publishedAt: item.publishedAt ?? null,
      confirmed: item.sourceTrust === 'high' && Boolean(item.publishedAt),
      sourceCount: 1,
      marketMove15mPct: null,
      fundingDeltaPctPoints: null,
      sourceKind: item.sourceTrust === 'high' ? 'official' : 'proxy',
      comparability: 'comparable',
      groupType: deps.groupTypeOf(domain)
    } }
  }
}
