import { MARKET_ANALYSIS_CONTRACT_POLICY } from '../../../contracts/marketAnalysisContracts'
import { analysisConclusionPushEligible } from './analysisConclusionPush'
import type { AnalysisLine } from './analysisLineRegistry'
import { buildAnalysisMessages } from './analysisModelPrompt'
import { repairableRejection } from './analysisModelRepair'
import { validateAnalysisModelOutput, type ValidatedAnalysisModelOutput } from './analysisOutputValidator'
import { buildAnalysisSummary, buildPredictionRecords, buildPublishedTimeline } from './analysisRecordBuilders'

/**
 * 市场线（R39 §2）。
 *
 * 它不认识 `snapshot.trigger`：提示词、输出契约与校验都不带触发段。写库副作用是它独有的
 * ——预测行、发布时间轴、组当前结论指针、会话摘要、结论推送。
 *
 * 版本号是线的事实：运行行写的是「哪条线的第几版提示词/技能」，不是全局常量。
 */
export const marketAnalysisLine: AnalysisLine = Object.freeze({
  analysisKind: 'market',
  promptVersion: 'market-analysis-v3',
  skillVersion: 'market-analysis-v1',
  outputSchemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion,

  buildMessages(snapshot, significanceSignals, session, context) {
    return buildAnalysisMessages(snapshot, significanceSignals, session, context.proseLanguage,
      context.profile === undefined ? {} : { profile: context.profile })
  },

  validate(raw, evidence, focus, context) {
    const trigger = context.trigger === undefined
      ? undefined
      : { ...context.trigger, ...(context.newsAnchor === undefined ? {} : { newsAnchor: context.newsAnchor }) }
    return validateAnalysisModelOutput(raw, evidence, focus, trigger)
  },

  repairableRejections: repairableRejection,

  async persist(run, output, deps) {
    // 线自己的校验器产出的值：这里把类型收回来，别的线看不到它。
    const validated = output as ValidatedAnalysisModelOutput
    const group = deps.repository.getEventGroup?.(run.eventGroupId)
    if (!group) throw new Error('analysis-event-group-not-found')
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
    const currentVersion = deps.repository.latestSummaryVersion?.(run.eventGroupId)
      ?? (group.currentSummaryId ? deps.repository.getSummary?.(group.currentSummaryId)?.version ?? 0 : 0)
    const summary = buildAnalysisSummary(run, validated, currentVersion + 1, deps.now, deps.idFactory, deps.proseLanguage)
    const predictions = buildPredictionRecords(summary, validated, deps.now, deps.idFactory)
    const timeline = buildPublishedTimeline(run, summary, deps.idFactory)
    deps.repository.commitSuccessfulAnalysis({ runId: run.id, summary, predictions, timeline })
    // 摘要写进会话；原文仍在 mi_analysis_io，按 run id 读出，不复制到这来。失败不阻断发布，
    // 留痕在 helper 里（读者打开只剩卡片时，事后只有那条 marker 能查得到）。
    await deps.appendRunSummary?.({ runId: run.id, summary: summary.conclusion?.summary ?? summary.eventAssessment ?? '' })
    // N12：**达到门槛**的那次、写入记录之后，提交一次结论推送。判据是原因码，不是触发键——
    // 键记的是阶段，消息面达门槛的运行也长着宏观的样子（`analysisConclusionPushEligible` 一处判）。
    const triggerReasonCode = deps.repository.triggerReasonOf?.(run.id)
    if (deps.notifyAnalysisConclusion !== undefined && analysisConclusionPushEligible({
      triggerKey: run.triggerKey,
      ...(triggerReasonCode === undefined ? {} : { reasonCode: triggerReasonCode })
    })) {
      try {
        const trigger = deps.readTriggerSignal?.(run.triggerKey) ?? {}
        const citedFactIds = Object.freeze([...new Set([
          ...validated.knownFacts.map((claim) => claim.factId),
          ...validated.marketReaction.flatMap((claim) => claim.factIds)
        ])])
        await deps.notifyAnalysisConclusion({
          runId: run.id,
          triggerKey: run.triggerKey,
          // 桶 = 原因码 + 事件：不同事件各算一次，同一条事件重复触发仍是一个桶。
          bucket: `${triggerReasonCode ?? 'signal'}:${run.eventGroupId}`,
          // 标题的来源分类只看运行行的 moduleId（历史行为 null → 「来源未知」）。
          moduleId: run.moduleId ?? null,
          cutoff: deps.snapshot.asOf,
          summary: validated.conclusion.summary,
          conclusionDirection: validated.conclusion.direction,
          citedFactIds,
          ...(trigger.direction === undefined ? {} : { triggerDirection: trigger.direction }),
          ...(trigger.factIds === undefined ? {} : { triggerFactIds: trigger.factIds }),
          occurredAt: deps.now
        })
      } catch {
        // 通知是记录的附加物：发不出去不许把一次成功的分析变成失败。
      }
    }
  }
})
