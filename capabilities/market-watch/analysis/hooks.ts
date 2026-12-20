import type {
  AnalysisCapabilityHookContribution,
  AnalysisContentCheckResult,
  AnalysisContextMetric,
  AnalysisDecisionContext,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunDecision,
  AnalysisSelfReviewContext,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisValidationRules } from '@platform/ai/analysis-run'

import { MARKET_WATCH_RAT_AGENT_ID } from '../agents/roles'
import { marketWatchAnalysisVocabulary } from './analysisVocabulary'
import { divergenceDefectOf, type AnalysisDivergenceStance } from './analysisDivergenceConsistency'
import { marketStateProfile } from './analysisSessionProfiles.marketState'
import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import { marketStateTriggerLegVerdict } from './marketStateTriggerLeg'
import {
  MARKET_STATE_WEEKLY_REASON_CODE,
  MARKET_STATE_SIGNAL_TRIGGER_PREFIX,
  MARKET_STATE_WEEKLY_TRIGGER_PREFIX
} from './marketStateTriggerKeys'

/**
 * market-watch 的能力分析钩子贡献（第 2 类 exemplar）。
 *
 * 本文件只提供"槽位"：触发键声明、可读名词表、上下文限制、档位表、对话档位与署名角色。
 * 完整钩子的必需方法（matchTrigger/buildPrompt/buildSnapshot/validateOutput）由本能力在
 * 第 2 类实现批次补齐后，再由装配处用 `mergeAnalysisHookSlots` 合并到对应基础钩子上。
 */
type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

const marketWatchReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(marketWatchAnalysisVocabulary.metric),
  subject: localizedZh(marketWatchAnalysisVocabulary.subject),
  caveat: localizedZh(marketWatchAnalysisVocabulary.caveat)
})

type MarketStateContentOutput = Readonly<{
  divergences?: readonly AnalysisDivergenceStance[] | undefined
  transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  marketReaction: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  directions: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
}>

/**
 * 市场状态输出的领域内容校验：背离一致性 + 触发腿引用（与原 `analysisContentChecks`
 * 里由 market-watch 提供的两条逐值一致，只报规则与细节，不判成败）。
 */
export function marketStateContentChecks(input: AnalysisValidateContext): readonly AnalysisContentCheckResult[] {
  const output = input.output as MarketStateContentOutput
  const facts = input.snapshot.facts
  const results: AnalysisContentCheckResult[] = []
  const divergence = divergenceDefectOf(output.divergences, facts)
  if (divergence === 'unknown-pair') results.push(Object.freeze({ rule: analysisValidationRules.unknownReference }))
  if (divergence === 'contradiction') results.push(Object.freeze({ rule: analysisValidationRules.divergenceContradiction }))
  const legVerdict = marketStateTriggerLegVerdict(output, facts, {
    moduleId: input.run.moduleId ?? null,
    triggerKey: input.run.triggerKey
  })
  if (legVerdict.kind === 'missing') {
    results.push(Object.freeze({
      rule: analysisValidationRules.marketStateWithoutTriggerLeg,
      detail: `trigger-leg:${legVerdict.leg}`
    }))
  }
  if (legVerdict.kind === 'not-applicable') {
    results.push(Object.freeze({
      rule: analysisValidationRules.marketStateWithoutTriggerLeg,
      notApplicable: Object.freeze([legVerdict.note])
    }))
  }
  return Object.freeze(results)
}

/** 市场状态上下文里的读数词（两档问题白名单 + 本包词表里的背离/行情指标）。 */
const marketStateContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  [...new Set([
    ...marketStateProfile.questions.flatMap(question => question.metrics),
    ...marketStateWeeklyProfile.questions.flatMap(question => question.metrics),
    ...Object.keys(marketWatchAnalysisVocabulary.metric)
  ])].map(code => Object.freeze({ code, factIds: Object.freeze([code]) }))
)

/**
 * 模块闸/显著性门闸：市场状态没有自己的模块闸（产品 `analysisModuleGates` 显式 pass-through），
 * 只有周档不走显著性、带原因码 `market-state-weekly`；其余触发键直接放行。
 */
export function decideMarketStateRun(input: AnalysisDecisionContext): AnalysisRunDecision {
  if (input.run.triggerKey.startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX)) {
    return Object.freeze({ kind: 'not-applicable', reasonCode: MARKET_STATE_WEEKLY_REASON_CODE })
  }
  return Object.freeze({ kind: 'proceed' })
}

/**
 * 自审回合：产品 `analysisSelfReview` 目前只对 `fear-greed` 档开（四段 + 六路），
 * 市场状态没有自己的自审回合；槽位返回 undefined，保持行为不变。
 */
export function marketStateSelfReview(input: AnalysisSelfReviewContext): undefined {
  void input
  return undefined
}

export const marketWatchAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'market-watch',
    analysisKind: 'market',
    analysisId: 'market-state',
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: MARKET_STATE_SIGNAL_TRIGGER_PREFIX,
          category: 'market-state',
          moduleId: 'market-state'
        }),
        Object.freeze({
          prefix: MARKET_STATE_WEEKLY_TRIGGER_PREFIX,
          category: 'market-state-weekly',
          moduleId: 'market-state'
        })
      ]),
      readableNames: () => marketWatchReadableNames,
      caveats: () => Object.freeze([
        Object.freeze({ code: 'cross-asset-read-failed' }),
        Object.freeze({ code: 'cross-asset-legs-missing' }),
        Object.freeze({ code: 'us-cash-session' }),
        Object.freeze({ code: 'tokenized-index-proxy' })
      ]),
      contextMetrics: () => marketStateContextMetrics,
      contentChecks: marketStateContentChecks,
      selfReview: marketStateSelfReview,
      decideRun: decideMarketStateRun,
      profiles: Object.freeze([
        Object.freeze({
          id: marketStateProfile.id,
          triggerKeys: Object.freeze([MARKET_STATE_SIGNAL_TRIGGER_PREFIX]),
          moduleIds: Object.freeze(['market-state']),
          promptVersion: 'market-state-v1'
        }),
        Object.freeze({
          id: marketStateWeeklyProfile.id,
          triggerKeys: Object.freeze([MARKET_STATE_WEEKLY_TRIGGER_PREFIX]),
          moduleIds: Object.freeze(['market-state']),
          promptVersion: 'market-state-weekly-v1'
        })
      ]),
      dialogue: Object.freeze({
        profiles: Object.freeze([marketStateProfile.id, marketStateWeeklyProfile.id])
      }),
      agentRole: () => Object.freeze({
        agentId: MARKET_WATCH_RAT_AGENT_ID,
        roleKey: 'market-state'
      })
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
