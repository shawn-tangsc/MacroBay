import type {
  AnalysisCapabilityHookContribution,
  AnalysisReadableName,
  AnalysisReadableNames
} from '@platform/ai/analysis-run/contracts/hooks'

import { SENTIMENT_TIGER_AGENT_ID } from '../agents/roles'
import { sentimentAnalysisVocabulary } from './analysisVocabulary'
import { fearGreedProfile } from './fearGreedProfile'
import { fearGreedSelfReview } from './selfReview'

/**
 * sentiment（寅虎 · 恐惧贪婪）的能力分析钩子贡献。
 *
 * 本文件只提供可交付的槽位：触发键声明、可读名词表、上下文缺口与读数、档位、对话档位与署名角色。
 * 完整基础钩子（matchTrigger/buildPrompt/buildSnapshot/validateOutput）由后续平台接入批次补齐，
 * 装配处用 `mergeAnalysisHookSlots` 把同身份的槽位并入基础钩子。
 *
 * 故意留空的槽位：
 * - `contentChecks`：产品 `analysisContentChecks` 目前没有恐贪专属判据（`sentimentNotWeighed` 属舆情线），
 *   不造空规则；
 * - `selfReview`：恐贪自审的领域实现已迁入 `./selfReview`，槽位接在其上；平台
 *   `AnalysisSelfReviewContext` 已带可选 `invokeText`（`AnalysisSelfReviewInvokeText`），
 *   有调用面时执行完整自审，缺省时返回 undefined，不改发布闸门。
 */
type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

const sentimentReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(sentimentAnalysisVocabulary.metric),
  caveat: localizedZh(sentimentAnalysisVocabulary.caveat),
  fearGreedBand: localizedZh(sentimentAnalysisVocabulary.fearGreedBand)
})

/** 恐贪指数与期权偏斜共用 `signal.<moduleId>.<ruleId>` 一个模块前缀（同一 rule / 同一模块）。 */
export const FEAR_GREED_SIGNAL_TRIGGER_PREFIX = 'signal.fear-greed.'

const contextMetrics = Object.freeze(
  Object.keys(sentimentAnalysisVocabulary.metric).map((code) => Object.freeze({
    code,
    factIds: Object.freeze([code])
  }))
)

const contextCaveats = Object.freeze(
  Object.keys(sentimentAnalysisVocabulary.caveat).map((code) => Object.freeze({ code }))
)

export const sentimentAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'sentiment',
    analysisKind: 'market',
    analysisId: 'fear-greed',
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: FEAR_GREED_SIGNAL_TRIGGER_PREFIX,
          category: 'fearGreed',
          moduleId: 'fear-greed'
        })
      ]),
      readableNames: () => sentimentReadableNames,
      caveats: () => contextCaveats,
      contextMetrics: () => contextMetrics,
      selfReview: fearGreedSelfReview,
      profiles: Object.freeze([
        Object.freeze({
          id: fearGreedProfile.id,
          triggerKeys: Object.freeze([FEAR_GREED_SIGNAL_TRIGGER_PREFIX]),
          moduleIds: Object.freeze(['fear-greed'])
        })
      ]),
      dialogue: Object.freeze({
        profiles: Object.freeze([fearGreedProfile.id])
      }),
      agentRole: () => Object.freeze({
        agentId: SENTIMENT_TIGER_AGENT_ID,
        roleKey: 'fear-greed'
      })
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
