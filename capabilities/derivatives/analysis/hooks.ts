import type {
  AnalysisCapabilityHookContribution,
  AnalysisCapabilityHookSlots,
  AnalysisContextCaveat,
  AnalysisContextMetric,
  AnalysisReadableName,
  AnalysisReadableNames
} from '@platform/ai/analysis-run/contracts/hooks'

import { DERIVATIVES_DOG_AGENT_ID } from '../agents/roles'
import { FUTURES_CROWDING_FACT_METRIC_LIST } from '../contracts/futuresCrowdingFacts'
import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { positioningProfile } from './positioningProfile'

/**
 * derivatives 的能力分析钩子贡献（第 2 类契约，见 platform/ai/analysis-run/README.md）。
 *
 * 本文件只交付槽位：触发键、可读名词表、上下文缺口/读数、档位、对话档位与署名角色。
 * 完整钩子的必需方法（matchTrigger/buildPrompt/buildSnapshot/validateOutput）由本能力在
 * 后续批次补齐后，再经装配处 `mergeAnalysisHookSlots` 合并到对应基础钩子上。
 *
 * 拥挤度（多空比 / 足迹 / 清算地图）没有独立模块信号触发键：它的读数与缺口词随
 * `open-interest` / `funding-rate` 两条分析上下文进入（同在 `positioning` 档），不另造
 * 产品模块闭集里不存在的死前缀。
 *
 * 本批不声明 contentChecks / selfReview：产品 `analysisContentChecks` 与 `analysisSelfReview`
 * 当前没有 derivatives 专属规则（自审只对 fear-greed 档启用；内容检查只有通用规则与
 * 日历/舆情/市场状态锚点）。待合约领域校验规则迁入时再挂这两个槽位，今天不造空壳规则。
 */
type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

const derivativesReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(derivativesAnalysisVocabulary.metric),
  positioningState: localizedZh(derivativesAnalysisVocabulary.positioningState),
  caveat: localizedZh(derivativesAnalysisVocabulary.caveat)
})

/** 合约域读数：持仓/费率 + 合约拥挤度七条（事实 id 由运行时快照生成，槽位先只声明指标码）。 */
const derivativesContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  [
    'funding-rate-percent',
    'open-interest-notional-usd',
    'open-interest-change-24h-pct',
    'positioning-state',
    ...FUTURES_CROWDING_FACT_METRIC_LIST
  ].map((code) => Object.freeze({ code, factIds: Object.freeze([]) }))
)

/** 合约域缺口：拥挤度未配置 / 读不到 / 确实没有 / 现价位置判不了。 */
const derivativesContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze([
  Object.freeze({ code: 'futures-crowding-not-configured' }),
  Object.freeze({ code: 'futures-crowding-unavailable' }),
  Object.freeze({ code: 'futures-crowding-empty' }),
  Object.freeze({ code: 'futures-crowding-position-unknown' })
])

const OPEN_INTEREST_SIGNAL_TRIGGER_PREFIX = 'signal.open-interest.'
const FUNDING_RATE_SIGNAL_TRIGGER_PREFIX = 'signal.funding-rate.'
/** 与 briefing 分析导读表 `analysisProfilesByModuleId` 的 06-positioning@1 同字。 */
const POSITIONING_PROMPT_VERSION = '06-positioning@1'

function slotsFor(triggerPrefix: string, moduleId: 'open-interest' | 'funding-rate'): AnalysisCapabilityHookSlots {
  return Object.freeze({
    triggerKeys: Object.freeze([
      Object.freeze({
        prefix: triggerPrefix,
        // 与产品 analysisTriggerOrigin 的「永续持仓」一档同字：持仓与费率两个模块共这一档。
        category: 'perpetualPosition',
        moduleId
      })
    ]),
    readableNames: () => derivativesReadableNames,
    caveats: () => derivativesContextCaveats,
    contextMetrics: () => derivativesContextMetrics,
    profiles: Object.freeze([
      Object.freeze({
        id: positioningProfile.id,
        triggerKeys: Object.freeze([triggerPrefix]),
        moduleIds: Object.freeze([moduleId]),
        promptVersion: POSITIONING_PROMPT_VERSION
      })
    ]),
    dialogue: Object.freeze({ profiles: Object.freeze([positioningProfile.id]) }),
    agentRole: () => Object.freeze({
      agentId: DERIVATIVES_DOG_AGENT_ID,
      roleKey: 'open-interest'
    })
  })
}

export const derivativesAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'derivatives',
    analysisKind: 'market',
    analysisId: 'open-interest',
    slots: slotsFor(OPEN_INTEREST_SIGNAL_TRIGGER_PREFIX, 'open-interest')
  }),
  Object.freeze({
    capabilityId: 'derivatives',
    analysisKind: 'market',
    analysisId: 'funding-rate',
    slots: slotsFor(FUNDING_RATE_SIGNAL_TRIGGER_PREFIX, 'funding-rate')
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
