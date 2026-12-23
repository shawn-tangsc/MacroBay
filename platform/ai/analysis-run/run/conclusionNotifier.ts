import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { analysisConclusionPushesPhone } from './conclusionPushQuota'
import {
  analysisConclusionPushPolicy,
  buildAnalysisConclusionRequest,
  firstSentenceLengthOf,
  type AnalysisPushLanguage,
  type ConclusionPushBindings
} from './conclusionPush'

/**
 * AI 分析结论推送（N12）的**出站层**：判定层给的结论翻成一次提交。
 *
 * 只在这一个地方拼请求：提交点只有一个（分析写入记录之后）。触发来源分类与可读名由注入的
 * 能力钩子绑定给出（`bindings.triggerOriginOf` / `bindings.readableNames`），通知事件 id 也由绑定注入。
 */

export type AnalysisConclusionNotice = Readonly<{
  runId: string
  triggerKey: string
  cutoff: string
  bucket: string
  moduleId?: string | null
  summary: string
  /** 没有方向题的档不传；下文也不传 direction。 */
  conclusionDirection?: 'bullish' | 'bearish' | 'range' | 'undecided' | 'mixed'
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
  narrativeSections?: readonly string[]
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
  sourceAgentId?: string
  itemId?: string
  occurredAt: string
  bodyByLanguage?: Readonly<Record<AnalysisPushLanguage, string>>
}>

export type AnalysisConclusionNotifierDeps = Readonly<{
  submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  now: () => string
  timeZone: () => string
  log?: (entry: Readonly<{
    marker: string
    runId: string
    firstSentenceLength?: number
    stage?: string
    reason?: string
    error?: string
  }>) => void
  /** 能力钩子/文案/事件键绑定（由产品装配注入）。 */
  bindings: ConclusionPushBindings
}>

/** 读者时区的「今天」：`YYYY-MM-DD`，只用来给计数分桶，不参与任何显示。 */
export function analysisPushDayOf(now: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
  } catch {
    return now.slice(0, 10)
  }
}

export type AnalysisConclusionPushOutcome = Readonly<{ state: 'pushed' } | { state: 'skipped'; reason: string } | { state: 'failed'; reason: string }>

export function createAnalysisConclusionNotifier(deps: AnalysisConclusionNotifierDeps): (notice: AnalysisConclusionNotice) => Promise<AnalysisConclusionPushOutcome> {
  const counts = new Map<string, { day: string; module: number; byBucket: Map<string, number> }>()
  const bucketOf = (now: string, timeZone: string) => {
    const day = analysisPushDayOf(now, timeZone)
    const existing = counts.get(day)
    if (existing !== undefined) return existing
    volumeAnomalyLogged.clear()
    const fresh = { day, module: 0, byBucket: new Map<string, number>() }
    counts.set(day, fresh)
    return fresh
  }
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)))
  const volumeAnomalyLogged = new Set<string>()
  return async (notice) => {
    if (notice.summary.trim().length === 0) {
      log({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: notice.runId, stage: 'content', reason: 'empty-summary' })
      return { state: 'skipped', reason: 'empty-summary' }
    }
    try {
      const now = deps.now()
      const timeZone = deps.timeZone()
      const dayCounts = bucketOf(now, timeZone)
      const sentToday = { byBucket: dayCounts.byBucket.get(notice.bucket) ?? 0, module: dayCounts.module }
      const delivery = analysisConclusionPushesPhone({ sentToday, now }, analysisConclusionPushPolicy.perBucketDailyLimit)
      const firstSentenceLength = firstSentenceLengthOf(notice.summary)
      if (firstSentenceLength > 60) {
        log?.({ marker: 'MI_ANALYSIS_FIRST_SENTENCE_LONG', runId: notice.runId, firstSentenceLength })
      }
      const centerOnly = delivery.centerOnly
      if (centerOnly) {
        log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: notice.runId, stage: 'delivery',
          reason: delivery.reason ?? 'center-only' })
      }
      const request: NotificationSubmitRequest = {
        eventTypeId: deps.bindings.eventTypeId,
        ...(notice.sourceAgentId === undefined ? {} : { sourceAgentId: notice.sourceAgentId }),
        ...(notice.itemId === undefined ? {} : { sourceItemId: notice.itemId }),
        ...buildAnalysisConclusionRequest({
          summary: notice.summary,
          ...(notice.bodyByLanguage === undefined ? {} : { bodyByLanguage: notice.bodyByLanguage }),
          ...(notice.sessionPlan === undefined ? {} : { sessionPlan: notice.sessionPlan }),
          ...(notice.narrativeSections === undefined ? {} : { narrativeSections: notice.narrativeSections }),
          ...(notice.trigger === undefined ? {} : { trigger: notice.trigger }),
          ...(notice.conclusionDirection === undefined ? {} : { direction: notice.conclusionDirection }),
          originCategory: deps.bindings.triggerOriginOf({
            triggerKey: notice.triggerKey,
            moduleId: notice.moduleId ?? null
          })?.category,
          originModuleId: notice.moduleId ?? null,
          triggerKey: notice.triggerKey,
          cutoff: notice.cutoff,
          occurredAt: notice.occurredAt,
          centerOnly
        }, deps.bindings)
      }
      const outcome = await deps.submit(request)
      if (outcome.kind !== 'accepted') {
        const mergedBy = outcome.kind === 'merged' ? (outcome.mergedBy ?? 'dedupe-key-matched') : outcome.kind
        log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: notice.runId, stage: 'platform', reason: mergedBy })
        return { state: 'skipped' as const, reason: mergedBy }
      }
      log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSHED', runId: notice.runId, stage: 'submit', reason: centerOnly ? 'center-only' : 'push' })
      dayCounts.module += 1
      dayCounts.byBucket.set(notice.bucket, (dayCounts.byBucket.get(notice.bucket) ?? 0) + 1)
      if (dayCounts.module >= analysisConclusionPushPolicy.volumeAnomalyThreshold && !volumeAnomalyLogged.has(notice.moduleId ?? '')) {
        volumeAnomalyLogged.add(notice.moduleId ?? '')
        console.log(JSON.stringify({
          marker: 'mi.push.volume-anomaly', moduleId: notice.moduleId ?? 'unknown', date: dayCounts.day,
          count: dayCounts.module, threshold: analysisConclusionPushPolicy.volumeAnomalyThreshold
        }))
      }
      return { state: 'pushed' as const }
    } catch (error) {
      log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: notice.runId, stage: 'notifier',
        error: error instanceof Error ? `${error.name}:${error.message}` : String(error) })
      return { state: 'failed', reason: error instanceof Error ? `${error.name}:${error.message}` : String(error) }
    }
  }
}
