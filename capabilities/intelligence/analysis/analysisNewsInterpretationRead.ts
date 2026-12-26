import type { AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import type { SourceCatalogReader } from '@capabilities/data-sources'
import type { NewsInterpretationLastRun, NewsInterpretationReadResult } from '../contracts/newsSentimentUiContracts'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { IntelligenceItem } from '../schema/intelligenceItem'
import { buildEvidenceFingerprint, isStalledAnalysisRun } from '@platform/ai/analysis-run'
import { signalLedgerKeyVariants } from '@platform/ai/analysis-run/run/signalLedgerKeys'
import { analysisRunDisplayStatusOf } from '@capabilities/shared-contracts'
import { isNewsSeveritySource } from './analysisItemSeverity'
import { interpretationAdmission } from './analysisNewsInterpretationAdmission'
import { newsSentimentDedupeKey } from '../news-sentiment/newsSentimentTriggerPolicy'

/**
 * 「AI 解读」的只读判读：这条新闻有没有已有解读、是哪份证据的。
 *
 * 判断「查看 / 再次解读」只比一对证据指纹；`snapshotHash` 的输入含 `asOf`，读写两侧各算一次必然
 * 不同，拿它判会永远显示「再次解读」。当前指纹走与冻结**同一条**预计算
 * （`prepareMarketAnalysisSnapshot`），不许另写一份组装逻辑。
 */
/** 建一次证据指纹最多等多久；超时按「这次建不出」返回，不把界面拖住。 */
const FINGERPRINT_TIMEOUT_MS = 1_000
/** 指纹缓存：右键菜单、详情、请求三条路都会问同一条新闻，一分钟内不重复建证据。 */
const FINGERPRINT_CACHE_MS = 60_000

export type NewsInterpretationItem = IntelligenceItem

export type NewsInterpretationItemLookup =
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'found' | 'title-not-recorded'; item: NewsInterpretationItem }>

export type NewsInterpretationPreparedSnapshot =
  | Readonly<{ state: 'unavailable'; errorCode: string }>
  | Readonly<{ evidenceFingerprint: string }>

export type NewsInterpretationSnapshotPreparer = (
  input: Readonly<{ eventGroupId: string; asOf: string; triggeredItemId?: string }>
) => Promise<NewsInterpretationPreparedSnapshot>

/** 账本读口只取这两列（#103 读侧最小设计 §5.1：与列表「已分析」同一本信号账本）。 */
export type NewsInterpretationLedgerRow = Readonly<{ changeHash: string; analysisRunId: string | null }>

/**
 * 按条目读判读的有界查找依赖（2026-12-26 架构设计 §5.6）：
 * 账本候选 + 显式锚定组 + 组内 run + 单条 run/组/快照；**不再需要 listEventGroups/listRuns 全量列表**。
 */
export type NewsInterpretationRunLookupRepository = Readonly<{
  listLatestSignalLedgerStates: (changeHashes: readonly string[]) => readonly NewsInterpretationLedgerRow[]
  getRun: (runId: string) => AnalysisRun | undefined
  getEventGroup: (eventGroupId: string) => EventGroup | undefined
  listRunsForGroup: (eventGroupId: string) => readonly AnalysisRun[]
  listEventGroupsAnchoringItem: (itemId: string) => readonly EventGroup[]
  getSnapshot: (snapshotId: string) => EvidenceSnapshot | undefined
}>

export type NewsInterpretationReaderDependencies = Readonly<{
  prepareSnapshot: NewsInterpretationSnapshotPreparer
  pipeline: Readonly<{ listItems: () => readonly NewsInterpretationItem[] }>
  readItem?: Readonly<{ read: (itemId: string) => NewsInterpretationItemLookup }>
  repository: NewsInterpretationRunLookupRepository & Readonly<{
    getSummaryForRun: (runId: string) => AnalysisSummary | undefined
  }>
  latestNewsSentiment?: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  catalog: SourceCatalogReader
  now: () => string
}>

export type NewsInterpretationRunMatch = Readonly<{ run: AnalysisRun; snapshot: EvidenceSnapshot }>

export type NewsInterpretationRunLookup = Readonly<{
  group: EventGroup | undefined
  groupRuns: readonly AnalysisRun[]
  /** 为这条新闻冻过快照的那些运行，按结束时刻从新到旧。 */
  matchedRuns: readonly NewsInterpretationRunMatch[]
  /**
   * 候选快照有读不出来（`getSnapshot` 抛错/坏 JSON），且没能靠其它可读快照确认这条新闻的归属：
   * 按「读不到/明确失败」处理，不静默成「没有」。无关组/无关 run 的坏快照不影响本字段。
   */
  snapshotUnreadable: boolean
}>

/**
 * 新信号入口建的新闻组（`signalAnalysisRequest.findOrCreateGroup`）`eventRefs=[]`，靠 `mergeKey` 的
 * 新闻锚认条目：`signal|news-sentiment|item:<itemId>` 或无 storyKey 的 `item:`；story 组
 * `signal|news-sentiment|story:<UTC日>:<锚点 itemId>`。旧 `eventRefs` 组继续认（见 `newsInterpretationRunLookup`）。
 */
function mergeKeyAnchorsItem(mergeKey: string, itemId: string): boolean {
  const anchor = mergeKey.split('|').at(-1) ?? ''
  if (anchor.startsWith('item:')) return anchor.slice('item:'.length) === itemId
  if (anchor.startsWith('story:')) {
    const rest = anchor.slice('story:'.length)
    const separator = rest.indexOf(':')
    return separator > 0 && rest.slice(separator + 1) === itemId
  }
  return false
}

/**
 * 这条新闻的事件组与运行查找（2026-12-26 架构最小设计 §5：按条目直查账本，不再扫组猜运行）。
 *
 * 权威索引 = 与列表「已分析」同一本信号账本：
 * - `key = dedupeKey ?? item:<itemId>`（调用方由最新判定行的 `newsSentimentDedupeKey` 算，storyKey 优先），
 *   查 `signalLedgerKeyVariants(key)` 一次 `listLatestSignalLedgerStates`；只认 `changeHash` 属于本键变体的行，
 *   每行非空 `analysisRunId` → `getRun`。账本候选归属只认账本，不按快照 `trigger.itemId` 过滤
 *   （story 非锚点条目共用同一 storyKey，也能命中）。
 * - 手动「AI 解读」不写账本（R39 §6），所以**合并**一路有界的旧组兼容：只读显式锚定该条目的组
 *   （`listEventGroupsAnchoringItem`，SQL 走 eventRefs / 新闻 item 锚 / story 锚），组内 run 仍按
 *   快照 `trigger.itemId === itemId` 匹配（同组别的条目的运行不串）。两路合并、同一 run 去重。
 * - 坏快照只可能出现在本条目候选 run 上，逐条 try/catch 隔离（记 `MI_NEWS_INTERPRETATION_SNAPSHOT_UNREADABLE`）；
 *   无关组/无关 run 永不读。`snapshotUnreadable` 只在「本条目候选有读失败且没有任何可读匹配」时为 true；
 *   无任何候选（无账本行、无锚定组）→ 零快照读取、false。
 * - 组选择：最新匹配候选所在组 → 无候选时第一个锚定组 → 无（孤儿 run 不进候选）。
 */
export function newsInterpretationRunLookup(
  repository: NewsInterpretationRunLookupRepository,
  itemId: string,
  dedupeKey?: string
): NewsInterpretationRunLookup {
  const baseKey = typeof dedupeKey === 'string' && dedupeKey.trim().length > 0 ? dedupeKey.trim() : `item:${itemId}`
  const variants = signalLedgerKeyVariants(baseKey)
  const variantSet = new Set(variants)
  let snapshotUnreadable = false
  const noteUnreadable = (run: AnalysisRun, snapshotId: string, error: unknown): void => {
    snapshotUnreadable = true
    console.warn(JSON.stringify({
      marker: 'MI_NEWS_INTERPRETATION_SNAPSHOT_UNREADABLE', itemId, runId: run.id, snapshotId,
      error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
    }))
  }
  const matchedRuns: NewsInterpretationRunMatch[] = []
  const seenRuns = new Set<string>()
  const readCandidate = (run: AnalysisRun, accept: (snapshot: EvidenceSnapshot) => boolean): void => {
    if (typeof run.snapshotId !== 'string' || run.snapshotId.length === 0) return
    try {
      const snapshot = repository.getSnapshot(run.snapshotId)
      // 快照行不在 = 没有，不算坏快照（沿用旧语义）。
      if (snapshot !== undefined && accept(snapshot)) matchedRuns.push({ run, snapshot })
    } catch (error) {
      noteUnreadable(run, run.snapshotId, error)
    }
  }
  // 1) 信号账本候选（归属只认账本；同一 run 只读一次快照）。
  for (const row of repository.listLatestSignalLedgerStates(variants)) {
    if (!variantSet.has(row.changeHash)) continue
    const runId = row.analysisRunId
    if (typeof runId !== 'string' || runId.length === 0 || seenRuns.has(runId)) continue
    seenRuns.add(runId)
    const run = repository.getRun(runId)
    if (run === undefined) continue
    // 组已被清理的孤儿 run 跳过（→ none，不 failed）。
    if (repository.getEventGroup(run.eventGroupId) === undefined) continue
    readCandidate(run, () => true)
  }
  // 2) 旧组兼容（手动 AI 解读不写账本）：只读显式锚定该条目的组，组内按快照 trigger.itemId 匹配。
  const anchored = repository.listEventGroupsAnchoringItem(itemId)
    .filter(group => group.eventRefs.includes(itemId) || mergeKeyAnchorsItem(group.mergeKey, itemId))
  for (const group of anchored) {
    for (const run of repository.listRunsForGroup(group.id)) {
      if (seenRuns.has(run.id)) continue
      seenRuns.add(run.id)
      readCandidate(run, snapshot => snapshot.trigger?.itemId === itemId)
    }
  }
  matchedRuns.sort((left, right) => finishedAt(right.run).localeCompare(finishedAt(left.run)))
  // 组选择：最新匹配候选所在组 → 无候选时第一个锚定组（含还没 run 的手动组，供 reader 算指纹）→ 无。
  const newest = matchedRuns[0]
  const group = (newest === undefined ? undefined : repository.getEventGroup(newest.run.eventGroupId)) ?? anchored[0]
  const unreadable = snapshotUnreadable && matchedRuns.length === 0
  if (group === undefined) return { group: undefined, groupRuns: [], matchedRuns: [], snapshotUnreadable: unreadable }
  return { group, groupRuns: repository.listRunsForGroup(group.id), matchedRuns, snapshotUnreadable: unreadable }
}

/** 最近一条成功、且属于这条新闻的判读运行；没有就是没有（摘要是否可读由调用方判）。 */
export function latestSucceededNewsInterpretationRun(
  repository: NewsInterpretationRunLookupRepository,
  itemId: string,
  dedupeKey?: string
): NewsInterpretationRunMatch | undefined {
  return newsInterpretationRunLookup(repository, itemId, dedupeKey).matchedRuns.find(entry => entry.run.status === 'succeeded')
}

export function createNewsInterpretationReader(
  deps: NewsInterpretationReaderDependencies
): (itemId: string) => Promise<NewsInterpretationReadResult> {
  /** 此刻会冻结成的那份证据的指纹；建不出（没有判定、或建不出证据引用）就是 null。 */
  const fingerprintCache = new Map<string, { value: string | null; at: number }>()
  /** 这条新闻最后一次算不出指纹的具名原因：给 read 的结果带出去，界面与日志都能看到。 */
  const fingerprintReasons = new Map<string, string>()
  async function currentFingerprint(itemId: string, runLookup: NewsInterpretationRunLookup): Promise<string | null> {
    const cached = fingerprintCache.get(itemId)
    const nowMs = Date.parse(deps.now())
    if (cached !== undefined && Number.isFinite(nowMs) && nowMs - cached.at < FINGERPRINT_CACHE_MS) return cached.value
    // 与写端点同一个取法：条目只认持久化读口，内存 Map 不是判据（否则「库里有、内存里没有」
    // 的新闻在这一步就算不出指纹，读者拿到的是「证据建不出来」）。
    const lookup = deps.readItem
      ? deps.readItem.read(itemId)
      : (() => {
          const found = deps.pipeline.listItems().find(candidate => candidate.itemId === itemId)
          if (!found) return { state: 'not-found' as const }
          return (found.title ?? '').trim().length > 0 ? { state: 'found' as const, item: found } : { state: 'title-not-recorded' as const, item: found }
        })()
    if (lookup.state === 'not-found') { fingerprintReasons.set(itemId, 'item-not-found'); return null }
    const item = lookup.item
    const group = runLookup.group
    if (!group) {
      fingerprintReasons.set(itemId, runLookup.snapshotUnreadable ? 'snapshot-unreadable' : 'no-group')
      return null
    }
    try {
      // 建证据要查日历/多路数据；日历源超时的时候这一步会跟着同步等下去，读者点一下就整屏卡死
      // （2026-12-04 生产：12:51–12:52 日历一路 Request timed out，点击期间主进程被占住）。
      // 只限制「这次请求等多久」：超时就当这次没建出证据，底层查询自己跑完不影响界面。
      const prepared = await Promise.race([
        deps.prepareSnapshot({
          eventGroupId: group.id, asOf: deps.now(),
          ...(isNewsSeveritySource(item.sourceId) ? { triggeredItemId: itemId } : {})
        }),
        new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), FINGERPRINT_TIMEOUT_MS))
      ])
      if (prepared === 'timeout') {
        fingerprintReasons.set(itemId, 'fingerprint-timeout')
        console.warn(JSON.stringify({ marker: 'MI_NEWS_INTERPRETATION_FINGERPRINT_TIMEOUT', itemId }))
        return null
      }
      if ('state' in prepared) {
        fingerprintCache.set(itemId, { value: null, at: Date.parse(deps.now()) })
        // 建不出证据就必须说清是哪一步（2026-12-03 用户截图「这条新闻的引用建不出来」）：
        // 返回 null 只有「做不了」，日志里要留得住原因，否则只能靠猜。
        fingerprintReasons.set(itemId, `evidence:${prepared.errorCode}`)
        console.warn(JSON.stringify({
          marker: 'MI_NEWS_INTERPRETATION_EVIDENCE_MISSING', itemId, errorCode: prepared.errorCode
        }))
        return null
      }
      fingerprintCache.set(itemId, { value: prepared.evidenceFingerprint, at: Date.parse(deps.now()) })
      fingerprintReasons.delete(itemId)
      return prepared.evidenceFingerprint
    } catch (error) {
      fingerprintReasons.set(itemId, `threw:${error instanceof Error ? error.name : 'unknown'}`)
      console.warn(JSON.stringify({
        marker: 'MI_NEWS_INTERPRETATION_EVIDENCE_MISSING', itemId,
        error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
      }))
      return null
    }
  }

  /** 取条目：持久化读口优先（内存只是缓存，不进判据）。 */
  const readItem = (itemId: string) => deps.readItem
    ? deps.readItem.read(itemId)
    : (() => {
        const item = deps.pipeline.listItems().find(candidate => candidate.itemId === itemId)
        if (!item) return { state: 'not-found' as const }
        return (item.title ?? '').trim().length > 0 ? { state: 'found' as const, item } : { state: 'title-not-recorded' as const, item }
      })()

  return async function readNewsInterpretation(itemId: string): Promise<NewsInterpretationReadResult> {
    const lookup = readItem(itemId)
    const item = lookup.state === 'not-found' ? undefined : lookup.item
    // 菜单可用性也走同一处准入：没有判定/没有发布时间/来源不在表里时，不声称「此刻能解读」。
    const admission = interpretationAdmission(item, {
      catalog: deps.catalog,
      ...(deps.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: deps.latestNewsSentiment }),
      now: deps.now
    })
    // 准入不过也是「指纹算不出来」的一种，必须留具名原因：否则 `null` 被上层翻成
    // 「引用建不出来」时一个 `detail` 都没有（2026-12-07 那次 `detail: null` 的形状）。
    if (!admission.ok) fingerprintReasons.set(itemId, `admission:${admission.reason}`)
    // 同一次详情读取复用一次 lookup：currentFingerprint 与主读不再各扫一遍（#103 设计 §5.5）。
    // 账本键与列表「已分析」同源：最新判定行有 storyKey 用 storyKey，否则 item:<itemId>。
    const newestSentiment = admission.ok ? deps.latestNewsSentiment?.(itemId, deps.now()) : undefined
    const dedupeKey = newestSentiment === undefined ? undefined : newsSentimentDedupeKey(newestSentiment)
    const runLookup = admission.ok ? newsInterpretationRunLookup(deps.repository, itemId, dedupeKey) : undefined
    const currentEvidenceFingerprint = runLookup === undefined ? null : await currentFingerprint(itemId, runLookup)
    const fingerprintReason = fingerprintReasons.get(itemId)
    const reasonFields = fingerprintReason === undefined ? {} : { currentEvidenceFingerprintReason: fingerprintReason }
    if (!admission.ok || !item) return { itemId, state: 'none', currentEvidenceFingerprint, ...reasonFields }
    if (runLookup === undefined || !runLookup.group) {
      return {
        itemId, state: 'none', currentEvidenceFingerprint, ...reasonFields,
        ...(runLookup?.snapshotUnreadable === true ? { currentEvidenceFingerprintReason: 'snapshot-unreadable' } : {})
      }
    }
    const runs = runLookup.groupRuns
    // 卡住的运行不算「正在解读」：进程被挂起、调用没回来、作业掉了，这三种都会留下一条永远
    // `running` 的行；把它当在飞，界面就永远显示「正在生成」。收尸由恢复与周期性清点负责，
    // 这里只保证读者不会看到一个不会再动的进度。
    const inFlight = runs.find(run => (run.status === 'queued' || run.status === 'running') && !isStalledAnalysisRun(run, deps.now()))
    if (inFlight) return { itemId, state: 'in-flight', runId: inFlight.id, currentEvidenceFingerprint, ...reasonFields }
    // 为这条新闻冻过快照的那些运行，按结束时刻从新到旧：同组别的条目的摘要不能算这条的解读。
    const forItem = runLookup.matchedRuns
    const answered = forItem.find(entry => entry.run.status === 'succeeded')
    const lastRun = lastRunOf(forItem[0])
    if (answered === undefined) {
      return {
        itemId, state: 'none', currentEvidenceFingerprint, ...reasonFields, ...(lastRun ? { lastRun } : {}),
        ...(runLookup.snapshotUnreadable ? { currentEvidenceFingerprintReason: 'snapshot-unreadable' } : {})
      }
    }
    const snapshot = answered.snapshot
    // 正文只有摘要 id 这一条路（`getSummary({id})`）；拿不到摘要就不许报 `available`——
    // 摘要行会被保留策略删掉而同组的运行行留下，那种组合只回 runId 就是「成功但空节」。
    const summary = deps.repository.getSummaryForRun(answered.run.id)
    if (!summary) return { itemId, state: 'none', currentEvidenceFingerprint, ...reasonFields, ...(lastRun ? { lastRun } : {}) }
    const triggerFact = snapshot.facts.find(fact => fact.factId === snapshot.trigger?.factId)
    return {
      itemId, state: 'available', runId: answered.run.id, summaryId: summary.id,
      generatedAt: summary.createdAt ?? answered.run.completedAt ?? answered.run.queuedAt,
      snapshotHash: snapshot.snapshotHash,
      dataAsOf: snapshot.asOf,
      evidenceScope: {
        asOf: snapshot.asOf, dataCutoff: snapshot.dataCutoff,
        factCount: snapshot.facts.length, evidenceRefCount: snapshot.evidenceRefs.length,
        domains: [...new Set(snapshot.facts.map(fact => fact.domain))].sort()
      },
      evidenceFingerprint: buildEvidenceFingerprint({ facts: snapshot.facts, evidenceRefs: snapshot.evidenceRefs }),
      currentEvidenceFingerprint,
      ...reasonFields,
      ...(triggerFact?.subjectLabel ? { subjectLabel: triggerFact.subjectLabel } : {})
    }
  }
}

/** 结束时刻（没有结束时刻用排队时刻；两者都没有就排到最后）。 */
function finishedAt(run: AnalysisRun): string {
  return run.completedAt ?? run.queuedAt ?? ''
}

/** 这些终态意味着「点过了，但没有正文可读」。 */
const UNPRODUCTIVE_RUN_STATUSES: ReadonlySet<AnalysisRun['status']> =
  new Set<AnalysisRun['status']>(['failed', 'invalid-output', 'cancelled', 'stale', 'superseded', 'skipped'])

/**
 * 最近一次运行没产出时，把失败报给界面（读者据此看到失败态 + 重试，而不是停在「正在生成」）。
 * 只报最近一次：更早的失败已被后一次尝试覆盖，报它会让读者以为点过一次失败就永远失败。
 */
function lastRunOf(entry: Readonly<{ run: AnalysisRun }> | undefined): NewsInterpretationLastRun | undefined {
  if (!entry) return undefined
  // 历史行不改写：按 failure_code 归类（旧的 failed + event-stale / 低于门槛读成 stale / skipped）。
  const status = analysisRunDisplayStatusOf(entry.run)
  if (!UNPRODUCTIVE_RUN_STATUSES.has(status)) return undefined
  return {
    runId: entry.run.id,
    status: status as NewsInterpretationLastRun['status'],
    failureCode: entry.run.failureCode ?? null,
    finishedAt: entry.run.completedAt ?? null
  }
}
