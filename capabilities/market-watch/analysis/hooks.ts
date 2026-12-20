import type {
  AnalysisCapabilityHookContribution,
  AnalysisContextMetric,
  AnalysisDecisionContext,
  AnalysisRunDecision,
  AnalysisSelfReviewContext
} from '@platform/ai/analysis-run/contracts/hooks'

import { MARKET_WATCH_RAT_AGENT_ID } from '../agents/roles'
import { marketWatchAnalysisVocabulary } from './analysisVocabulary'
import { buildMarketStatePrompt, matchMarketStateTrigger, validateMarketStateOutput } from './marketStateBase'
import { buildMarketStateSnapshot } from './marketStateSnapshot'
import { buildMarketStateWorkRecord } from './marketStateWorkRecord'
import { marketStateContentChecks } from './marketStateContentChecks'
import { marketWatchReadableNames } from './marketStateReadableNames'
import { marketStateProfile } from './analysisSessionProfiles.marketState'
import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import {
  MARKET_STATE_WEEKLY_REASON_CODE,
  MARKET_STATE_SIGNAL_TRIGGER_PREFIX,
  MARKET_STATE_WEEKLY_TRIGGER_PREFIX
} from './marketStateTriggerKeys'

export { marketStateContentChecks }

/**
 * market-watch 的能力分析钩子贡献（第 2 类 exemplar）。
 *
 * 槽位提供触发键声明、可读名词表、上下文限制、档位表、对话档位与署名角色；第 3 批 base
 * 已交 `matchTrigger` / `buildPrompt` / `validateOutput`（见 `marketStateBase.ts`），
 * `buildSnapshot` 待按裁定 C 单独补齐，未交时由产品过渡基座兜底。
 */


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
    }),
    /**
     * 第 3 批 base：四项都从本能力公开入口提供（§4.1.14 裁定 C）。
     */
    base: Object.freeze({
      matchTrigger: matchMarketStateTrigger,
      buildPrompt: buildMarketStatePrompt,
      buildSnapshot: buildMarketStateSnapshot,
      validateOutput: validateMarketStateOutput,
      buildWorkRecord: buildMarketStateWorkRecord
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
