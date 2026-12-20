import type {
  AnalysisCapabilityHookContribution,
  AnalysisReadableName,
  AnalysisReadableNames
} from '@platform/ai/analysis-run/contracts/hooks'

import { MARKET_WATCH_RAT_AGENT_ID } from '../agents/roles'
import { marketWatchAnalysisVocabulary } from './analysisVocabulary'
import { marketStateProfile } from './analysisSessionProfiles.marketState'
import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import {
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
