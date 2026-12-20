import type {
  AnalysisCapabilityHookContribution
} from '@platform/ai/analysis-run/contracts/hooks'

import { SENTIMENT_TIGER_AGENT_ID } from '../agents/roles'
import { sentimentAnalysisVocabulary } from './analysisVocabulary'
import {
  buildFearGreedPrompt,
  FEAR_GREED_SIGNAL_TRIGGER_PREFIX,
  matchFearGreedTrigger,
  sentimentReadableNames,
  validateFearGreedOutput
} from './fearGreedBase'
import { buildFearGreedSnapshot } from './fearGreedSnapshot'
import { fearGreedProfile } from './fearGreedProfile'
import { buildFearGreedWorkRecord } from './fearGreedWorkRecord'
import { fearGreedSelfReview } from './selfReview'

/**
 * sentiment（寅虎 · 恐惧贪婪）的能力分析钩子贡献。
 *
 * 槽位 + 第 3 批已实现的 base 钩子：`matchTrigger` / `buildPrompt` / `validateOutput`
 * 在 `./fearGreedBase`，`buildSnapshot` 在 `./fearGreedSnapshot`（§4.1.14 裁定 C 的运行时注入），
 * `buildWorkRecord`（W2，只产内容不写库）在 `./fearGreedWorkRecord`。
 * 装配处用
 * `mergeAnalysisHookSlots` 把同身份的槽位并入基础钩子。
 *
 * 故意留空的槽位：
 * - `contentChecks`：产品 `analysisContentChecks` 目前没有恐贪专属判据（`sentimentNotWeighed` 属舆情线），
 *   不造空规则；
 * - `selfReview`：恐贪自审的领域实现已迁入 `./selfReview`，槽位接在其上；平台
 *   `AnalysisSelfReviewContext` 已带可选 `invokeText`（`AnalysisSelfReviewInvokeText`），
 *   有调用面时执行完整自审，缺省时返回 undefined，不改发布闸门。
 */
export { FEAR_GREED_SIGNAL_TRIGGER_PREFIX } from './fearGreedBase'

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
    }),
    base: Object.freeze({
      matchTrigger: matchFearGreedTrigger,
      buildPrompt: buildFearGreedPrompt,
      buildSnapshot: buildFearGreedSnapshot,
      validateOutput: validateFearGreedOutput,
      buildWorkRecord: buildFearGreedWorkRecord
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
