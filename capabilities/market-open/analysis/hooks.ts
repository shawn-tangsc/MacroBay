import type {
  AnalysisCapabilityHookContribution,
  AnalysisContextCaveat,
  AnalysisContextMetric,
  AnalysisRunContext
} from '@platform/ai/analysis-run/contracts/hooks'

import { MARKET_OPEN_ROOSTER_AGENT_ID } from '../agents/roles'
import { MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY } from '../contracts/triggerKeys'
import { marketOpenAnalysisVocabulary } from './analysisVocabulary'
import { buildDailyStrategyPrompt, dailyStrategyReadableNames, matchDailyStrategyTrigger, DAILY_STRATEGY_ANALYSIS_ID, DAILY_STRATEGY_PROFILE_ID, DAILY_STRATEGY_PROMPT_VERSION } from './dailyStrategyBase'
import { validateDailyStrategyOutput } from './dailyStrategyValidate'
import { buildIntradayReviewPrompt, matchIntradayReviewTrigger, INTRADAY_REVIEW_ANALYSIS_ID, INTRADAY_REVIEW_PROFILE_ID, INTRADAY_REVIEW_PROMPT_VERSION } from './intradayReviewBase'
import { validateIntradayReviewOutput } from './intradayReviewValidate'

/**
 * market-open 新档分析钩子贡献（2026-12-26 实现计划）：08:00 单次结构化 `daily-strategy`。
 *
 * 旧 `session-open` 五问对话/plan 的钩子贡献已退场（旧文件保留只读供历史，旧三场触发键不再匹配）。
 * 盘中复判 `intraday-review` 的单次调用、快照与触发接线由后续切片加入。
 */
const marketOpenContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze(
  Object.keys(marketOpenAnalysisVocabulary.caveat).map(code => Object.freeze({ code }))
)

const emptyContextMetrics: readonly AnalysisContextMetric[] = Object.freeze([])

export const marketOpenAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'market-open',
    analysisKind: 'market',
    analysisId: DAILY_STRATEGY_ANALYSIS_ID,
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY,
          category: 'scheduledOpen',
          moduleId: null
        })
      ]),
      readableNames: () => dailyStrategyReadableNames,
      caveats: () => marketOpenContextCaveats,
      contextMetrics: () => emptyContextMetrics,
      profiles: Object.freeze([
        Object.freeze({
          id: DAILY_STRATEGY_PROFILE_ID,
          triggerKeys: Object.freeze([MARKET_OPEN_DAILY_OPEN_TRIGGER_KEY, 'manual.refresh', 'manual.initial']),
          promptVersion: DAILY_STRATEGY_PROMPT_VERSION
        })
      ]),
      agentRole: () => Object.freeze({
        agentId: MARKET_OPEN_ROOSTER_AGENT_ID,
        roleKey: 'scheduledOpen'
      })
    }),
    base: Object.freeze({
      matchTrigger: matchDailyStrategyTrigger,
      buildPrompt: buildDailyStrategyPrompt,
      // 动态导入避免 hooks -> briefing 主入口 -> generated hooks 的静态循环。
      buildSnapshot: async (input: AnalysisRunContext) => (await import('./dailyStrategySnapshot')).buildDailyStrategySnapshot(input),
      validateOutput: validateDailyStrategyOutput
    })
  }),
  Object.freeze({
    capabilityId: 'market-open',
    analysisKind: 'market',
    analysisId: INTRADAY_REVIEW_ANALYSIS_ID,
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: 'market-open.intraday-review',
          category: 'intradayReview',
          moduleId: null
        })
      ]),
      readableNames: () => dailyStrategyReadableNames,
      caveats: () => marketOpenContextCaveats,
      contextMetrics: () => emptyContextMetrics,
      profiles: Object.freeze([
        Object.freeze({
          id: INTRADAY_REVIEW_PROFILE_ID,
          triggerKeys: Object.freeze(['market-open.intraday-review']),
          promptVersion: INTRADAY_REVIEW_PROMPT_VERSION
        })
      ]),
      agentRole: () => Object.freeze({
        agentId: MARKET_OPEN_ROOSTER_AGENT_ID,
        roleKey: 'scheduledOpen'
      })
    }),
    base: Object.freeze({
      matchTrigger: matchIntradayReviewTrigger,
      buildPrompt: buildIntradayReviewPrompt,
      buildSnapshot: async (input: AnalysisRunContext) => (await import('./intradayReviewSnapshot')).buildIntradayReviewSnapshot(input),
      validateOutput: validateIntradayReviewOutput
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
