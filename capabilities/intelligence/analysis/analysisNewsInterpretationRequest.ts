import type { AnalysisKind, AnalysisPhase, AnalysisRun, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import type { SourceCatalogReader } from '@capabilities/data-sources'
import {
  NEWS_INTERPRETATION_FAILURE_CODES, NEWS_INTERPRETATION_INSUFFICIENT_REASONS, NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS,
  type NewsInterpretationRequestResult
} from '../contracts/newsInterpretationRequestContracts'
import type { NewsInterpretationReadResult } from '../contracts/newsSentimentUiContracts'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { interpretationKindForGroup as platformInterpretationKindForGroup } from '@platform/ai/analysis-run'
import type { NewsInterpretationReaderDependencies } from './analysisNewsInterpretationRead'
import { interpretationAdmission } from './analysisNewsInterpretationAdmission'
import { newsSentimentTriggerPolicy } from '../news-sentiment/newsSentimentTriggerPolicy'
import { createNewsInterpretationReader } from './analysisNewsInterpretationRead'

/**
 * 按条「AI 解读」：写端点的判读流程（R37 §1.1 / §9.4）。
 *
 * 顺序是有意的——**先判能不能跑，再判要不要跑**：
 * 1. 条目不存在 / 源不在覆盖范围 / 没有可引用的发布时间 → `not-eligible` 三档；自动分析那把
 *    「值不值得花预算」的尺子（信任度、`relevanceOutcome`、`sentimentEligible`）不在这里用；
 * 2. 没有情绪判定 → `no-judgment`（读者只能等，不给重试；不先补判定，那要为一次点击多花一次模型调用）；
 * 3. 开关与模型就绪 → `not-ready`，**在入队前判**，否则先回 queued 再变成一次失败；
 * 4. 同组在飞 → `in-flight`（单飞，连点不会排第二条）；
 * 5. 同 item + 同证据指纹且已有可读摘要 → `already-available`；指纹不同才允许新建；
 * 6. 建不出触发项证据 → `insufficient-facts`（我们的问题，带可查原因）；
 * 7. 排队并观察冻结边界；失败按 §9.4 闭集映射，表外一律落默认码。
 *
 * 「市场事实最低 2 条」只在冻结路径判一次：端点若自己再判一遍，自动路径 1 条事实能跑、手动路径
 * 被拒，就是两把尺子。所以这里只把冻结回来的 `analysis-insufficient-data` 翻成读者能懂的原因。
 */
export type NewsInterpretationEnqueueInput = Readonly<{
  analysisKind: AnalysisKind
  eventGroupId: string
  moduleId?: string
  triggerKey: string
  analysisPhase: AnalysisPhase
  asOf: string
  triggeredItemId: string
}>

export type NewsInterpretationEnqueueOutcome =
  | Readonly<{ state: 'enqueued'; runId?: string }>
  | Readonly<{ state: 'in-flight'; runId?: string }>
  | Readonly<{ state: 'preparing'; runId?: string }>
  | Readonly<{ state: 'failed'; errorCode: string }>

export type NewsInterpretationEndpointDependencies = Omit<NewsInterpretationReaderDependencies, 'repository'> & Readonly<{
  repository: NewsInterpretationReaderDependencies['repository'] & Readonly<{
    listSnapshots: (eventGroupId: string) => readonly EvidenceSnapshot[]
    /** 写端点判「组里已有成功运行」仍用全量 run 列表（手动写路径既有行为，不属于详情读口；§5.6）。 */
    listRuns: () => readonly AnalysisRun[]
  }>
  isEnabled: () => Promise<boolean>
  ensureGroup: (itemId: string) => Promise<EventGroup | undefined>
  enqueue: (input: NewsInterpretationEnqueueInput) => Promise<NewsInterpretationEnqueueOutcome>
  /**
   * 读者手动点解读时，正文缺失就**现场取一次正文**（用户 2026-12-11：正文 0 字直接报
   * 「引用建不出来」，读者只能干看着）。取到就继续建证据；取不到才按「原文没取到」回。
   * 没接这个口子的构建保持原行为（不取、直接回 insufficient-facts）。
   */
  ensureBody?: (itemId: string) => Promise<Readonly<{ state: 'available' }> | Readonly<{ state: 'failed'; code: string }>>
}>

export function createNewsInterpretationEndpoints(deps: NewsInterpretationEndpointDependencies): Readonly<{
  readNewsInterpretation: (itemId: string) => Promise<NewsInterpretationReadResult>
  requestNewsInterpretation: (itemId: string) => Promise<NewsInterpretationRequestResult>
}> {
  const readNewsInterpretation = createNewsInterpretationReader(deps)

  async function requestNewsInterpretation(itemId: string): Promise<NewsInterpretationRequestResult> {
    // 条目只认持久化读口：界面读库，这条路也必须读库。重启后没被重新采集的新闻，库里在、
    // 内存里没有——按内存取就是「引用建不出来」（用户 2026-12-02 报的那次）。
    const lookup = deps.readItem
      ? deps.readItem.read(itemId)
      : (() => {
          const found = deps.pipeline.listItems().find(candidate => candidate.itemId === itemId)
          if (!found) return { state: 'not-found' as const }
          return (found.title ?? '').trim().length > 0
            ? { state: 'found' as const, item: found }
            : { state: 'title-not-recorded' as const, item: found }
        })()
    const item = lookup.state === 'not-found' ? undefined : lookup.item
    // 标题没落库时**不建组**：身份行与归并键都要用它，空着建组等于给同一条新闻另开一个故事。
    if (lookup.state === 'title-not-recorded') {
      return { state: 'not-eligible', itemId, reason: NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS.titleNotRecorded }
    }
    // 准入只有一处（`interpretationAdmission`）：抽屉右键、只读菜单、遗留手动刷新共用。
    const admission = interpretationAdmission(item, {
      catalog: deps.catalog,
      ...(deps.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: deps.latestNewsSentiment }),
      now: deps.now
    })
    if (!admission.ok) {
      if (admission.reason === 'no-judgment') return { state: 'no-judgment', itemId }
      return {
        state: 'not-eligible', itemId,
        reason: admission.reason === 'item-not-found' ? NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS.itemNotFound
          : admission.reason === 'source-not-covered' ? NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS.sourceNotCovered
            : NEWS_INTERPRETATION_NOT_ELIGIBLE_REASONS.itemNotEligible
      }
    }
    if (!await deps.isEnabled()) return { state: 'not-ready', itemId, failureCode: NEWS_INTERPRETATION_FAILURE_CODES.notEnabled }

    // 先确保事件组存在：当前证据指纹是按组算的，第一次点这条时还没有组，先建组才能判断
    // 「这条新闻此刻能不能建出可引用的证据」，也才能在排运行之前 fail-closed。
    const group = await deps.ensureGroup(itemId)
    if (!group) return { state: 'failed', itemId, failureCode: NEWS_INTERPRETATION_FAILURE_CODES.eventGroupNotFound }
    // 与卡片那条旧 IPC 共用同一份判定：sentiment 组（或带触发指针的组）走 news 线。
    const line = platformInterpretationKindForGroup(group, undefined, {
      newsModuleId: newsSentimentTriggerPolicy.moduleId,
      newsGroupTypes: ['sentiment'],
      hasTriggerSnapshot: eventGroupId => deps.repository.listSnapshots(eventGroupId).some(snapshot => snapshot.trigger !== undefined)
    })
    const read = await readNewsInterpretation(itemId)
    if (read.state === 'in-flight') return { state: 'in-flight', itemId, runId: read.runId }
    if (read.state === 'available' && read.currentEvidenceFingerprint === read.evidenceFingerprint) {
      // 同一条新闻、同一份证据、摘要真的读得到：复用，不新建一次运行。
      return {
        state: 'already-available', itemId, runId: read.runId, summaryId: read.summaryId,
        generatedAt: read.generatedAt, snapshotHash: read.snapshotHash, dataAsOf: read.dataAsOf,
        evidenceScope: read.evidenceScope, evidenceFingerprint: read.evidenceFingerprint
      }
    }
    // 指纹变了是「证据变了，应该重读」；算不出指纹时，**手动入口先现场取一次正文**再判——
    // 正文 0 字的老帖（2026-12-01 那条）手动点一次就该能读，不该只回一句「建不出来」。
    let missingFingerprint = read.currentEvidenceFingerprint === null
    if (missingFingerprint && deps.ensureBody !== undefined) {
      const fetched = await deps.ensureBody(itemId).catch(() => ({ state: 'failed' as const, code: 'body-fetch-failed' }))
      // 取到了：按「证据变了」继续排运行，不再走拒绝分支（冻结那一步会按新正文重建证据）。
      if (fetched.state === 'available') missingFingerprint = false
    }
    if (missingFingerprint) {
      return {
        state: 'insufficient-facts', itemId,
        details: {
          reason: NEWS_INTERPRETATION_INSUFFICIENT_REASONS.triggerEvidenceMissing,
          // 具名原因跟到读者这一层：`item-not-found`/`no-group`/`fingerprint-timeout`/`evidence:<码>`。
          ...(read.currentEvidenceFingerprintReason === undefined
            ? {}
            : { detail: read.currentEvidenceFingerprintReason })
        }
      }
    }
    // 组里已经有一份分析时，冻结必须以「重跑」而不是「首跑」进入：首跑在冻结边界会被
    // `analysis-already-available` 挡掉，读者会看到「点了没反应」。两条路径都必须带触发指针——
    // 串 `manual.refresh` = 一篇市场综述，正是这次线上看到的样子。
    const existing = Boolean(group.currentSummaryId) || deps.repository.listRuns()
      .some(run => run.eventGroupId === group.id && run.status === 'succeeded')
    const outcome = await deps.enqueue({
      analysisKind: line,
      eventGroupId: group.id,
      // 模块身份：作者路由靠它解到申猴（`MODULE_ZODIAC['news-sentiment']`），与自动那条
      // `signal.news-sentiment.*` 解出的是同一枚。不带它，`dshAnalysisRoleForTrigger` 对
      // `news.manual` 返回 undefined，运行就落回产品侧平台模型——2026-12-07 用户问「一致了吗」
      // 的答案就差在这里。模块 id 只取一处（触发策略），不在这里写第二个字面量。
      moduleId: newsSentimentTriggerPolicy.moduleId,
      // 按条解读只有这一个触发键（R39 §6）：它进 gate-exempt（手动路径），不占自动额度；
      // 首跑/重跑的区别由 phase 表达，不再借用 manual.* 的键。
      triggerKey: 'news.manual',
      analysisPhase: existing ? 'correction' : 'initial',
      asOf: deps.now(), triggeredItemId: itemId
    })
    if (outcome.state === 'enqueued') return { state: 'queued', itemId, ...(outcome.runId ? { runId: outcome.runId } : {}) }
    if (outcome.state === 'in-flight') return { state: 'in-flight', itemId, ...(outcome.runId ? { runId: outcome.runId } : {}) }
    // 冻结还在跑：对按条解读同样是「在飞」——它没失败，只是没在观察窗里结束。
    if (outcome.state === 'preparing') return { state: 'in-flight', itemId, ...(outcome.runId ? { runId: outcome.runId } : {}) }
    return failureFor(itemId, outcome.errorCode)
  }

  return { readNewsInterpretation, requestNewsInterpretation }
}

/**
 * 冻结失败的上游码 → 读者能行动的那几档；表外一律默认码（§9.4）。
 *
 * **上游的具名原因必须跟出来**：冻结抛的是
 * `analysis-missing-evidence:news-trigger-evidence-missing:<item-missing|verdict-missing|excerpt-missing|excerpt-unsafe>`，
 * 只按前缀映射会让四件事共用一句「引用建不出来」，读者与日志都查不出是哪一步
 * （2026-12-07：`verdict-missing` 被吞成 `detail: null`）。这里只取**上游自己写的那个段**，
 * 不自造：不认识的后缀原样带出去，界面按事实码显示。
 */
function failureFor(itemId: string, errorCode: string): NewsInterpretationRequestResult {
  if (errorCode.includes('news-trigger-evidence-missing') || errorCode.includes('analysis-missing-evidence')) {
    const detail = errorCode.split(':').at(-1)
    return {
      state: 'insufficient-facts', itemId,
      details: {
        reason: NEWS_INTERPRETATION_INSUFFICIENT_REASONS.triggerEvidenceMissing,
        ...(detail === undefined || detail.length === 0 || detail === errorCode ? {} : { detail })
      }
    }
  }
  if (errorCode.includes('analysis-insufficient-data')) {
    return { state: 'insufficient-facts', itemId, details: { reason: NEWS_INTERPRETATION_INSUFFICIENT_REASONS.marketFactsBelowMinimum } }
  }
  if (errorCode.includes('analysis-event-group-not-found')) return { state: 'failed', itemId, failureCode: NEWS_INTERPRETATION_FAILURE_CODES.eventGroupNotFound }
  return { state: 'failed', itemId, failureCode: NEWS_INTERPRETATION_FAILURE_CODES.requestFailed }
}

/**
 * 手动入口的准入**不套自动分析那把尺子**：自动分析判的是「这条值不值得花预算」，所以要信任度、
 * 要 `relevanceOutcome: full-intelligence`、要 `sentimentEligible`；读者在界面上点名要读这一条，
 * 这个意愿本身就是准入。用预算的尺子量读者的点名，就会出现「点一条已经有情绪判定的新闻，
 * 被告知不在可单独解读的范围内」——今天这次。
 *
 * 这里只留「这条新闻能不能被解读」的一条硬前提：有发布时间（触发事实要引它当发生时刻；
 * 没有时间戳的残片建不出触发事实，冻结那边本就会 fail-closed）。没有判定由下一步回 `no-judgment`，
 * 有判定却建不出证据引用由冻结回 `insufficient-facts`——两件事各有出口，不混进「不够格」。
 */
/** 判定是否已经写下来（端点只用它判 `no-judgment`；方向与强度由冻结路径与校验负责）。 */
export type NewsJudgementReader = (itemId: string, asOf: string) => NewsSentimentRecord | undefined
