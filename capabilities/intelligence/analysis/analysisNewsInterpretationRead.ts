import type { AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import type { SourceCatalogReader } from '@capabilities/data-sources'
import type { NewsInterpretationLastRun, NewsInterpretationReadResult } from '../contracts/newsSentimentUiContracts'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { IntelligenceItem } from '../schema/intelligenceItem'
import { buildEvidenceFingerprint, isStalledAnalysisRun } from '@platform/ai/analysis-run'
import { analysisRunDisplayStatusOf } from '@capabilities/shared-contracts'
import { isNewsSeveritySource } from './analysisItemSeverity'
import { interpretationAdmission } from './analysisNewsInterpretationAdmission'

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

export type NewsInterpretationReaderDependencies = Readonly<{
  prepareSnapshot: NewsInterpretationSnapshotPreparer
  pipeline: Readonly<{ listItems: () => readonly NewsInterpretationItem[] }>
  readItem?: Readonly<{ read: (itemId: string) => NewsInterpretationItemLookup }>
  repository: Readonly<{
    listEventGroups: () => readonly EventGroup[]
    listRuns: () => readonly AnalysisRun[]
    getSnapshot: (snapshotId: string) => EvidenceSnapshot | undefined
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

/** 新信号入口建的新闻组：`signal|news-sentiment|<锚>`（旧 `sentiment|…` 组走 eventRefs 兼容）。 */
function isNewsSignalGroup(group: EventGroup): boolean {
  return group.mergeKey.startsWith('signal|news-sentiment|')
}

/**
 * `snapshotId → trigger.itemId` 的不可变缓存（按 repository 实例隔离）。快照不可变，重复读同一
 * item 时不再反复全量解析 6 个 JSON 列；有界（极端长期进程超过上限整表清空重来）。
 * 注意只缓存「trigger.itemId」这个轻量值，匹配到的快照对象仍按需现取（不在缓存里囤整份快照）。
 */
const SNAPSHOT_TRIGGER_ITEM_CACHE = new WeakMap<object, Map<string, { itemId?: string }>>()

/**
 * 这条新闻的事件组与运行查找（R53 §9.4 WP3 抽出）：「按 item 找组 → 本次快照
 * `trigger.itemId` 匹配 → 按结束时刻从新到旧」只写这一处；「AI 解读」判读与按 itemId
 * 读分析结论共用，不另写第二份「最近成功 run」判据。
 *
 * 2026-12-26（#103）：新信号入口建的组 `eventRefs=[]`，旧 `eventRefs.includes` 找不到组 →
 * 判读读口报 `none`。修复按「先便宜后昂贵」：
 * 1. 先按组字段找候选组（旧 `eventRefs` 组 + `mergeKey` 新闻锚：`item:<itemId>` / `story:<日>:<锚>`），
 *    只读这些候选组的 run 快照——常规新闻（item 组）不扫别的组；
 * 2. 候选组为空时（story 组里非锚点条目），只在 `signal|news-sentiment|*` 新闻组的 run 里按快照
 *    `trigger.itemId` 反查；`snapshotId → trigger.itemId` 走不可变缓存，重复读不反复解析全量快照；
 * 3. **匹配仍逐条按快照 `trigger.itemId` 收 `matchedRuns`，同组别的条目的运行不串**；
 * 4. 每个 run 的快照读取单独 try/catch（记具名诊断 `MI_NEWS_INTERPRETATION_SNAPSHOT_UNREADABLE`）；
 *    无关组的坏快照不会被读到；候选快照读不出来且没有可确认的匹配时标 `snapshotUnreadable`，
 *    读口按明确失败/读不到处理，不静默成 `none`。
 */
export function newsInterpretationRunLookup(
  repository: Pick<NewsInterpretationReaderDependencies['repository'], 'listEventGroups' | 'listRuns' | 'getSnapshot'>,
  itemId: string
): NewsInterpretationRunLookup {
  const groups = repository.listEventGroups()
  const allRuns = repository.listRuns()
  // 1) 便宜候选组：旧 eventRefs 组 + mergeKey 新闻锚组。
  const anchored = groups.filter(candidate => candidate.eventRefs.includes(itemId) || mergeKeyAnchorsItem(candidate.mergeKey, itemId))
  // 2) 没有候选组时才退到新闻组扫描（story 组非锚点条目）。
  const scanGroups = anchored.length > 0 ? anchored : groups.filter(isNewsSignalGroup)
  const scanGroupIds = new Set(scanGroups.map(group => group.id))
  const scanRuns = allRuns.filter(run => scanGroupIds.has(run.eventGroupId) && typeof run.snapshotId === 'string')
  let cache = SNAPSHOT_TRIGGER_ITEM_CACHE.get(repository)
  if (cache === undefined) {
    cache = new Map()
    SNAPSHOT_TRIGGER_ITEM_CACHE.set(repository, cache)
  }
  let snapshotUnreadable = false
  const noteUnreadable = (run: AnalysisRun, snapshotId: string, error: unknown): void => {
    snapshotUnreadable = true
    console.warn(JSON.stringify({
      marker: 'MI_NEWS_INTERPRETATION_SNAPSHOT_UNREADABLE', itemId, runId: run.id, snapshotId,
      error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
    }))
  }
  const matchedRuns: NewsInterpretationRunMatch[] = []
  for (const run of scanRuns) {
    const snapshotId = run.snapshotId as string
    const cached = cache.get(snapshotId)
    let triggerItemId: string | undefined
    let freshSnapshot: EvidenceSnapshot | undefined
    if (cached !== undefined) {
      triggerItemId = cached.itemId
    } else {
      try {
        const snapshot = repository.getSnapshot(snapshotId)
        freshSnapshot = snapshot
        triggerItemId = snapshot?.trigger?.itemId
        cache.set(snapshotId, triggerItemId === undefined ? {} : { itemId: triggerItemId })
        if (cache.size > 20_000) cache.clear()
      } catch (error) {
        // 单个坏快照只影响这一条 run（跳过并留具名诊断），不拖垮整次查找。
        noteUnreadable(run, snapshotId, error)
        continue
      }
    }
    if (triggerItemId !== itemId) continue
    if (freshSnapshot !== undefined) {
      matchedRuns.push({ run, snapshot: freshSnapshot })
      continue
    }
    try {
      const snapshot = repository.getSnapshot(snapshotId)
      if (snapshot !== undefined) matchedRuns.push({ run, snapshot })
    } catch (error) {
      noteUnreadable(run, snapshotId, error)
    }
  }
  matchedRuns.sort((left, right) => finishedAt(right.run).localeCompare(finishedAt(left.run)))
  const matchedGroupIds = new Set(matchedRuns.map(entry => entry.run.eventGroupId))
  // 组选择：含最新匹配运行的组 → 任一含匹配运行的组 → 候选锚组（含还没 run 的）→ 无（孤儿/没有组）。
  const group = scanGroups.find(candidate => candidate.id === matchedRuns[0]?.run.eventGroupId && matchedGroupIds.has(candidate.id))
    ?? scanGroups.find(candidate => matchedGroupIds.has(candidate.id))
    ?? anchored[0]
    ?? (matchedGroupIds.size > 0 ? groups.find(candidate => matchedGroupIds.has(candidate.id)) : undefined)
  // 没有任何可归属的组（含组已被清理、run 还在的孤儿）：与旧行为一致，报没有，
  // 不凭一条指向不存在组的 run 声称「有判读」。
  if (group === undefined) return { group: undefined, groupRuns: [], matchedRuns: [], snapshotUnreadable }
  const groupRuns = allRuns.filter(run => run.eventGroupId === group.id)
  // 只有「候选快照读不出来、且没拿到任何可确认的匹配」才算读不到；匹配到了就不是读不到。
  return { group, groupRuns, matchedRuns, snapshotUnreadable: snapshotUnreadable && matchedRuns.length === 0 }
}

/** 最近一条成功、且快照属于这条新闻的判读运行；没有就是没有（摘要是否可读由调用方判）。 */
export function latestSucceededNewsInterpretationRun(
  repository: Pick<NewsInterpretationReaderDependencies['repository'], 'listEventGroups' | 'listRuns' | 'getSnapshot'>,
  itemId: string
): NewsInterpretationRunMatch | undefined {
  return newsInterpretationRunLookup(repository, itemId).matchedRuns.find(entry => entry.run.status === 'succeeded')
}

export function createNewsInterpretationReader(
  deps: NewsInterpretationReaderDependencies
): (itemId: string) => Promise<NewsInterpretationReadResult> {
  /** 此刻会冻结成的那份证据的指纹；建不出（没有判定、或建不出证据引用）就是 null。 */
  const fingerprintCache = new Map<string, { value: string | null; at: number }>()
  /** 这条新闻最后一次算不出指纹的具名原因：给 read 的结果带出去，界面与日志都能看到。 */
  const fingerprintReasons = new Map<string, string>()
  async function currentFingerprint(itemId: string, precomputed?: NewsInterpretationRunLookup): Promise<string | null> {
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
    const runLookup = precomputed ?? newsInterpretationRunLookup(deps.repository, itemId)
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
    // 同一次详情读取复用一次 lookup：currentFingerprint 与主读不再各扫一遍（#103 复核阻断 1）。
    const runLookup = admission.ok ? newsInterpretationRunLookup(deps.repository, itemId) : undefined
    const currentEvidenceFingerprint = admission.ok ? await currentFingerprint(itemId, runLookup) : null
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
