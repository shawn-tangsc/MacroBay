import { MARKET_ANALYSIS_CONTRACT_POLICY, type AnalysisRun, type AnalysisSummary, type TimelineEntry } from '@capabilities/briefing/browser'
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { agentRoles, analysisModuleZodiac } from './analysisRoleBindings'
import {
  sourceAgentIdOfBot as platformSourceAgentIdOfBot,
  sourceAgentIdOfModule as platformSourceAgentIdOfModule,
  sourceAgentIdOfRun as platformSourceAgentIdOfRun
} from '@platform/ai/analysis-run/run/sourceAgent'
import { analysisConclusionPushEligible, analysisConclusionPushPolicy } from '../notifications/analysisConclusionPush'
import { isGateExempt } from './analysisTriggerSourcePolicy'
/** 一条推送是哪个角色发的：平台 `run/sourceAgent` 保留选择顺序，这里只注入产品角色表与模块归属表。 */
function moduleAgentIdOf(moduleId: string): string | undefined {
  const declared = analysisModuleZodiac[moduleId]
  if (declared !== undefined) return agentRoles.find((role) => role.zodiacKey === declared)?.agentId
  return agentRoles.find((role) => role.zodiacKey === moduleId)?.agentId
}

export function sourceAgentIdOfModule(moduleId: ModuleSignalModuleId | string | null | undefined): string | undefined {
  return platformSourceAgentIdOfModule(moduleId, moduleAgentIdOf)
}

export function sourceAgentIdOfBot(
  botId: string | null | undefined,
  resolveRoleKey?: (botId: string) => string | undefined
): string | undefined {
  return platformSourceAgentIdOfBot(botId, resolveRoleKey)
}

export function sourceAgentIdOfRun(
  run: Readonly<{ authorBotId?: string | null; moduleId?: ModuleSignalModuleId | null }>,
  resolveRoleKey?: (botId: string) => string | undefined
): string | undefined {
  return platformSourceAgentIdOfRun(run, {
    resolveModuleAgent: moduleAgentIdOf,
    ...(resolveRoleKey === undefined ? {} : { resolveRoleKey })
  })
}
import type { AnalysisLine, AnalysisLinePersistDeps } from './analysisLines'
import { repairableRejection } from '@platform/ai/analysis-run/prompt/analysisModelRepair'
import {
  MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY,
  dailyStrategyAnalysisOutputOf,
  intradayReviewAnalysisOutputOf,
  isIntradayReviewOutput,
  isStrategyCallOutput,
  notifyMarketOpenIntradayAlert,
  publishDailyStrategyVerdict,
  recordIntradayReviewResult,
  validateAnalysisModelOutput,
  type ValidatedAnalysisModelOutput
} from '@capabilities/market-open'
import {
  buildAnalysisSummary as platformBuildAnalysisSummary,
  buildPublishedTimeline as platformBuildPublishedTimeline,
  type AnalysisRecordBuilderPolicy
} from '@platform/ai/analysis-run/run/recordBuilders'
import { nextSummaryVersionOf } from '@platform/ai/analysis-run/run/summaryVersion'
import { narrativeSectionsOf } from '@platform/ai/analysis-run/run/timelineNarrativeSections'

/**
 * 市场线（R39 §2）。
 *
 * 它不认识 `snapshot.trigger`：提示词、输出契约与校验都不带触发段。写库副作用是它独有的
 * ——预测行、发布时间轴、组当前结论指针、会话摘要、结论推送。
 *
 * 版本号是线的事实：运行行写的是「哪条线的第几版提示词/技能」，不是全局常量。
 */
const marketRecordPolicy: AnalysisRecordBuilderPolicy = {
  summaryIdPrefix: 'mi-as-',
  predictionIdPrefix: 'mi-pr-',
  timelineIdPrefix: 'mi-tl-',
  summarySchemaVersion: 3,
  predictionSchemaVersion: 1,
  timelineSchemaVersion: 1,
  defaultTimelineTitle: '市场分析已生成',
  horizonMs: {
    '0-15m': 15 * 60_000,
    '15m-2h': 2 * 60 * 60_000,
    '2h-24h': 24 * 60 * 60_000,
    '1d-3d': 3 * 24 * 60 * 60_000
  }
}

function buildAnalysisSummary(
  run: AnalysisRun,
  output: ValidatedAnalysisModelOutput,
  version: number,
  createdAt: string,
  idFactory: () => string,
  proseLanguage?: 'zh-CN' | 'en-US'
): AnalysisSummary {
  return platformBuildAnalysisSummary(run, output, version, createdAt, idFactory, marketRecordPolicy, proseLanguage)
}

function buildPublishedTimeline(
  run: AnalysisRun,
  summary: AnalysisSummary,
  idFactory: () => string,
  safeTitle = '市场分析已生成'
): TimelineEntry {
  return platformBuildPublishedTimeline(run, summary, idFactory, marketRecordPolicy, safeTitle)
}

/** §9.45：摘要带非空 postCard 才算「分析师决定送」；空对象/空文本/缺席都不送。 */
function postCardOfValue(value: unknown): Readonly<{ text: string }> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (Object.keys(record).some((key) => key !== 'text')) return undefined
  const text = record.text
  return typeof text === 'string' && text.trim() !== '' ? Object.freeze({ text }) : undefined
}

function withPostCardFrom(output: unknown, summary: AnalysisSummary): AnalysisSummary {
  const postCard = postCardOfValue(typeof output === 'object' && output !== null ? (output as Record<string, unknown>).postCard : undefined)
  return postCard === undefined ? summary : Object.freeze({ ...summary, postCard })
}

/** §9.45：成功落库后调可选观点卡写口；没有 postCard 不调，抛错/拒绝只日志，不改分析结果。 */
function recordAnalysisPostCardHook(deps: AnalysisLinePersistDeps, run: AnalysisRun, summary: AnalysisSummary): void {
  const hook = deps.recordAnalysisPostCard
  if (hook === undefined || postCardOfValue(summary.postCard) === undefined) return
  const reportFailure = (error: unknown): void => {
    try {
      deps.logPushDiagnostic?.({
        marker: 'MI_ANALYSIS_POST_CARD_FAILED', runId: run.id, stage: 'post-card',
        error: error instanceof Error ? `${error.name}:${error.message}` : String(error)
      })
    } catch {
      // 留痕失败不能反把一次成功分析变成失败。
    }
  }
  try {
    const outcome = hook({ run, summary })
    if (outcome !== undefined) void Promise.resolve(outcome).catch(reportFailure)
  } catch (error) {
    reportFailure(error)
  }
}

export const marketRuntimeLine: AnalysisLine = Object.freeze({
  analysisKind: 'market',
  promptVersion: 'market-analysis-v3',
  skillVersion: 'market-analysis-v1',
  outputSchemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion,

  validate(raw, evidence, focus, context) {
    const trigger = context.trigger === undefined
      ? undefined
      : { ...context.trigger, ...(context.newsAnchor === undefined ? {} : { newsAnchor: context.newsAnchor }) }
    return validateAnalysisModelOutput(raw, evidence, focus, trigger, { settleContent: context.settleContent === true })
  },

  repairableRejections: repairableRejection,

  async persist(run, output, deps) {
    // 线自己的校验器产出的值：这里把类型收回来，别的线看不到它。
    const validated = output as ValidatedAnalysisModelOutput
    const group = deps.repository.getEventGroup?.(run.eventGroupId)
    if (!group) throw new Error('analysis-event-group-not-found')
    // 酉鸡 08:00 新档（daily-strategy）：消费 `{ strategyCall }` + 冻结快照 + 共享配置 → RecordRevision
    // 落 market-open 自己的库（页面读口读它）；运行仓仍记一份由已冻结版本派生的摘要/时间轴。
    if (isStrategyCallOutput(output)) {
      const published = await publishDailyStrategyVerdict({
        run: {
          id: run.id, triggerKey: run.triggerKey, queuedAt: run.queuedAt,
          startedAt: run.startedAt, completedAt: run.completedAt
        },
        output,
        snapshot: deps.snapshot as never,
        now: deps.now,
        timeZone: deps.timeZone ?? 'UTC'
      })
      const summaryOutput = dailyStrategyAnalysisOutputOf(published.revision, deps.proseLanguage) as never
      const summary = platformBuildAnalysisSummary(
        run, summaryOutput, nextSummaryVersionOf(deps.repository, run.eventGroupId, group.currentSummaryId),
        deps.now, deps.idFactory, marketRecordPolicy, deps.proseLanguage
      )
      const timeline = platformBuildPublishedTimeline(run, summary, deps.idFactory, marketRecordPolicy)
      const carried = withPostCardFrom(output, summary)
      deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary: carried, timeline })
      recordAnalysisPostCardHook(deps, run, carried)
      return
    }
    // 酉鸡盘中复判（intraday-review）：只把 { intradayReview } 写回原记录版本的复判条目，
    // 不改 RecordRevision、不出新版本、不进往期；运行仓记一份最小摘要；成功后才推「盘中异动」。
    if (isIntradayReviewOutput(output)) {
      const stored = recordIntradayReviewResult({
        run: {
          id: run.id,
          triggerKey: run.triggerKey,
          triggerEventKey: (run as { triggerEventKey?: string | null }).triggerEventKey ?? null,
          eventGroupId: run.eventGroupId
        },
        output,
        now: deps.now,
        ...(deps.snapshot?.asOf === undefined ? {} : { dataCutoff: deps.snapshot.asOf })
      })
      const summaryOutput = intradayReviewAnalysisOutputOf(stored.review, deps.proseLanguage) as never
      const summary = platformBuildAnalysisSummary(
        run, summaryOutput, nextSummaryVersionOf(deps.repository, run.eventGroupId, group.currentSummaryId),
        deps.now, deps.idFactory, marketRecordPolicy, deps.proseLanguage
      )
      const timeline = platformBuildPublishedTimeline(run, summary, deps.idFactory, marketRecordPolicy)
      const carried = withPostCardFrom(output, summary)
      deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary: carried, timeline })
      recordAnalysisPostCardHook(deps, run, carried)
      if (stored.state === 'updated') {
        await notifyMarketOpenIntradayAlert({
          revision: stored.revision,
          review: stored.review,
          anomalies: stored.anomalies,
          timeZone: deps.timeZone ?? 'UTC'
        }).catch(() => false)
      }
      return
    }
    // 盘中复判跑出非 `{ intradayReview }` 形状：按复判没出来失败，不拿通用摘要路径兜底。
    if (run.triggerKey === MARKET_OPEN_INTRADAY_REVIEW_TRIGGER_KEY) {
      throw new Error('market-open-intraday-output-invalid')
    }
    /**
     * 版本号取**这一组已有的最大版本 + 1**，不取「当前摘要指针那一版的 + 1」。
     *
     * 2026-11-29 的事故：修正（correction）写的摘要不推进组指针（`0c4b30fca` 那条「首屏只由首次
     * 分析推进」），于是一个组只要有过一次修正，指针还停在首份，下一次修正算出的版本号正好等于
     * 上一份修正用过的号 → 撞 `unique(event_group_id, version)` → `analysis-storage-failed`，
     * 读者点「重新生成」永远失败，而且原因在编排器那一层被吞掉了。
     *
     * 版本号是「这一组第几份记录」，不是「首屏那一份的第几版」——新闻线一直按最大版本取，这里
     * 跟上，同一个问题不写两套。
     */
    // 版本规则在 `analysisSummaryVersion` 一处（同组 max + 1，不读指针）。
    const summary = buildAnalysisSummary(run, validated, nextSummaryVersionOf(deps.repository, run.eventGroupId, group.currentSummaryId), deps.now, deps.idFactory, deps.proseLanguage)
    // 预测行随预测表退役（S5 §9.2）：不再构造、不再落库；失效条件已随结论 payload 保存。
    const timeline = buildPublishedTimeline(run, summary, deps.idFactory)
    deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary, timeline })
    recordAnalysisPostCardHook(deps, run, summary)
    // 殿里那条指针在结论落库之后写：写失败只记日志，不影响这条结论。
    deps.recordDragonHall?.({ run, summary })
    
    // N12：**达到门槛**的那次、写入记录之后，提交一次结论推送。判据是原因码，不是触发键——
    // 键记的是阶段，消息面达门槛的运行也长着宏观的样子（`analysisConclusionPushEligible` 一处判）。
    //
    // 2026-12-01：这里原来只包一个 `catch {}`，于是「没推」在库里、日志里都查不到。现在**任何一条
    // 出口都留具名痕迹**：不入表 → SKIPPED（带是哪种「没进表」）、抛错 → FAILED、等不到回执 → FAILED(timeout)。
    // 有上限是因为那次故障的形状：平台提交队列卡在一条没返回的提交上，生产者一直 await，什么也看不出。
    const triggerReasonCode = deps.repository.triggerReasonOf?.(run.id)
    /**
     * 没装通知口 ≠ 没发生：2026-12-08 之前这一段整块跳过，什么都不留，于是「这次为什么没推」
     * 在库里、日志里都查不到。现在留一条具名跳过（`stage: wiring`），与「判据不过」分开。
     */
    if (deps.notifyAnalysisConclusion === undefined) {
      reportPushDiagnostic(deps.logPushDiagnostic, {
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'wiring', reason: 'notifier-not-wired'
      })
      deps.repository.recordPushOutcome?.({ runId: run.id, state: 'skipped', reason: 'notifier-not-wired', recordedAt: deps.now })
    } else {
      const eligible = analysisConclusionPushEligible({
        triggerKey: run.triggerKey,
        ...(triggerReasonCode === undefined ? {} : { reasonCode: triggerReasonCode })
      })
      if (!eligible) {
        /**
         * 三种「没推」要分开，否则日志会把「按口径不推」写成「缺了个理由码」（2026-12-09 用户
         * 看到 `no-reason-code:manual.refresh` 以为是缺陷）：
         * - `manual-trigger:<键>`：读者自己在界面上点的那一下（`analysisTriggerSourcePolicy` 的免闸键），
         *   屏幕上已经有结果，再推一条手机是自说自话——这是口径，不是缺码；
         * - `no-reason-code:<键>`：老行/没链上账本，读不出为什么跑；
         * - `code-not-in-entry-table:<码>`：有原因码但不在达门槛表里。
         */
        const reason = triggerReasonCode === undefined
          ? (isGateExempt(run.triggerKey) ? `manual-trigger:${run.triggerKey}` : `no-reason-code:${run.triggerKey}`)
          : `code-not-in-entry-table:${triggerReasonCode}`
        reportPushDiagnostic(deps.logPushDiagnostic, {
          marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'eligibility', reason
        })
        /**
         * **表里也要有一行**（用户 2026-12-13）：19:58 那次手动运行成功了、结论也写了，但推送结局表
         * 一行都没有——事后分不清「因为手动所以不推」和「评估根本没跑」。手动那次用一个短词
         * （`manual-run`）说清这是口径，不写成错误；另外两种照日志的原串记，不另造同义词。
         */
        const recordedReason = isGateExempt(run.triggerKey) ? 'manual-run' : reason.replace(/:.*$/u, '')
        deps.repository.recordPushOutcome?.({ runId: run.id, state: 'skipped', reason: recordedReason, recordedAt: deps.now })
      } else {
        try {
          const outcome = await withNotifyTimeout(deps.notifyAnalysisConclusion({
            runId: run.id,
            triggerKey: run.triggerKey,
            // 桶 = 原因码 + 事件：不同事件各算一次，同一条事件重复触发仍是一个桶。
            bucket: `${triggerReasonCode ?? 'signal'}:${run.eventGroupId}`,
            // 标题的来源分类只看运行行的 moduleId（历史行为 null → 「来源未知」）。
            moduleId: run.moduleId ?? null,
        // 谁发的这次运行：手机回复这条推送要落到那个角色（取不到就不传）。
        ...(sourceAgentIdOfRun(run) === undefined ? {} : { sourceAgentId: sourceAgentIdOfRun(run) }),
            cutoff: deps.snapshot.asOf,
            summary: validated.conclusion.summary,
            ...(validated.sessionPlan === undefined ? {} : { sessionPlan: validated.sessionPlan }),
            // 正文四段与时间轴同一份（用户 2026-12-08）：推送不再另拼「结论 + 建议/避免」。
            ...narrativeForPush(validated as unknown as { sessionNarrative?: unknown }),
            ...(validated.conclusion.direction === undefined ? {} : { conclusionDirection: validated.conclusion.direction }),
            occurredAt: deps.now
          }))
          // 三种结局都落一行（2026-12-09）：日志会轮转，库里这一行才是「那时到底推没推」的最终账。
          // 老装配的 notifier 可能什么都不返回（`void`）：那种情况不落行，也不编一个结局。
          if (outcome !== undefined) {
            deps.repository.recordPushOutcome?.({
              runId: run.id,
              ...(outcome.state === 'pushed' ? { state: 'pushed' as const } : { state: outcome.state, reason: outcome.reason }),
              recordedAt: deps.now
            })
          }
        } catch (error) {
          // 通知是记录的附加物：发不出去不许把一次成功的分析变成失败。
          const reason = error instanceof Error ? `${error.name}:${error.message}` : String(error)
          reportPushDiagnostic(deps.logPushDiagnostic, {
            marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: run.id, stage: 'notify', error: reason
          })
          deps.repository.recordPushOutcome?.({ runId: run.id, state: 'failed', reason, recordedAt: deps.now })
        }
      }
    }
  }
})

/**
 * 推送正文要用的两样（与时间轴同源）：四段本体 + 读数触发那句的依据。
 *
 * 都从这次运行的摘要里取（`sessionNarrative`）；旧记录没有就整块不传——推送退回老模板，
 * 不回改历史、也不编一段四段出来。字段按 unknown 读：摘要在契约上是宽形状。
 */
function narrativeForPush(summary: Readonly<{ sessionNarrative?: unknown }>): Readonly<{
  narrativeSections?: readonly string[]
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
}> {
  const narrative = summary.sessionNarrative
  if (typeof narrative !== 'object' || narrative === null) return {}
  const record = narrative as Record<string, unknown>
  const sections = narrativeSectionsOf({ sessionNarrative: record }).narrativeSections ?? []
  const trigger = record.trigger
  const hasTrigger = typeof trigger === 'object' && trigger !== null && typeof (trigger as { ruleId?: unknown }).ruleId === 'string'
  return {
    ...(sections.length === 0 ? {} : { narrativeSections: sections }),
    ...(hasTrigger ? { trigger: trigger as NonNullable<ReturnType<typeof narrativeForPush>['trigger']> } : {})
  }
}

/** 诊断出口：不传就不记（headless 装配），传了就不许它自己抛。 */
function reportPushDiagnostic(
  log: ((entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>) => void) | undefined,
  entry: Readonly<{ marker: string; runId: string; stage: string; reason?: string; error?: string }>
): void {
  if (log === undefined) return
  try {
    log(entry)
  } catch {
    // 留痕失败不能变成发布失败。
  }
}

/**
 * 等通知结果，但**有上限**：到点记一条 timeout 放行。
 *
 * 超时不等于没发——那次提交可能还在队列里排着。这里只保证「发布流程不被通知挂住」，
 * 以及「等不到的时候日志里有一行」，而不是替平台判它失败。
 */
async function withNotifyTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('analysis-conclusion-notify-timeout')), analysisConclusionPushPolicy.notifyTimeoutMs)
      })
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
