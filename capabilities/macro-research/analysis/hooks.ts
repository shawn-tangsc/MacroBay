import type {
  AnalysisCapabilityHookContribution,
  AnalysisContextCaveat,
  AnalysisContextMetric,
  AnalysisTriggerOrigin
} from '@platform/ai/analysis-run/contracts/hooks'

import { MACRO_RESEARCH_DRAGON_AGENT_ID } from '../agents/roles'
import { MARKET_ANALYSIS_POLICY_PATH_METRICS } from '../contracts/analysisPolicyPathMetrics'
import {
  MACRO_RESEARCH_MODULE_ID,
  MACRO_RESEARCH_TRIGGER_KEYS
} from '../contracts/analysisTrigger'
import { macroResearchAnalysisVocabulary } from './analysisVocabulary'
import { eventTradeProfileDeclarations } from './eventTradeProfiles'
import {
  buildMacroResearchPrompt,
  MACRO_RESEARCH_PROMPT_VERSION,
  macroResearchReadableNames,
  matchMacroResearchTrigger,
  validateMacroResearchOutput
} from './macroBase'
import { buildMacroResearchSnapshot } from './macroSnapshot'
import { buildDragonWorkRecord } from './dragonWorkRecord'
import { ustRatesProfile } from './ustRatesProfile'

/**
 * macro-research（辰龙 · 宏观研究所）的能力分析钩子贡献（第 2 类契约，见
 * platform/ai/analysis-run/README.md「能力钩子交付契约」）。
 *
 * 槽位：触发键声明与来源分类、可读名词表、上下文缺口/读数、档位、对话档位与署名角色。
 * 第 3 批 base 四项齐：`matchTrigger` / `buildPrompt` / `validateOutput`（见 `macroBase.ts`）与
 * `buildSnapshot`（见 `macroSnapshot.ts`，§4.1.14 C：运行时经 `configureMacroResearchRuntime(ports)`
 * 注入，未配置抛 `analysis-read-runtime-unconfigured`）。
 *
 * 本批不声明的槽位及理由：
 * - `contentChecks`：产品 `analysisContentChecks` 里属宏观域的只有政策路径概率引用与散文百分数
 *   出处两条（`analysisProbabilityCitation` 注入 `MARKET_ANALYSIS_POLICY_PATH_METRICS`），
 *   按设计 §4.1.11 已由本能力在 `base.validateOutput` 的引用规则里给；其余内容判据分属
 *   event-watch（发布锚点）/intelligence（舆情）/market-watch（背离）/sentiment，不归本能力。
 * - `selfReview`：产品 `analysisSelfReview` 只服务寅虎（fear-greed）档，本能力没有自审回合；
 *   且 `AnalysisSelfReviewContext` 目前没有模型调用面，等平台自审机制落库后再看。
 * - `decideRun`：`analysisSignificance*` 里本能力的纯判据（`providerReleaseSurprises`、
 *   `projectPreviousBaseline`、`normalizeMacroRouteMonths`、`providerReleaseSurprisePolicy.reasonCode`）
 *   已随本包公开入口转出；但 `AnalysisDecisionContext` 只有 run/now/timeZone/match，没有前后快照
 *   基线、也没有宏观路由读口，`decideRun` 今天做不出与产品闸门等价的判定。模块闸 `ust-rates`
 *   在产品侧是显式 pass-through。留待平台补齐槽位入参后接入。
 */

/** 宏观域缺口：美债/美元/黄金读数的时效与口径，以及政策路径的不可用/截断/口径。 */
const macroResearchContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze(
  Object.keys(macroResearchAnalysisVocabulary.caveat).map((code) => Object.freeze({ code }))
)

/**
 * 宏观域读数事实集：词表里的指标码 + 政策路径契约里的全部指标码（去重）。
 * 词表里没有的可读名的政策路径指标（`policy-expectation-change-24h`）也从契约取齐，
 * 免得「可用事实集」漏掉一条真实投影的 fact。
 */
const macroResearchContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  [...new Set([
    ...Object.keys(macroResearchAnalysisVocabulary.metric),
    ...Object.values(MARKET_ANALYSIS_POLICY_PATH_METRICS)
  ])].map((code) => Object.freeze({ code, factIds: Object.freeze([code]) }))
)

/**
 * 触发来源分类沿用产品 `triggerOrigin` 的类别词：`treasuryYield`（美债利率）、`ratePath`
 * （利率路径）、`macroDaily`（每日兜底）、`macroReading`（读者手动叫辰龙解读）。
 *
 * 两条信号规则共用 `signal.ust-rates.` 前缀，但规则 id 不同、类别也不同；`triggerOrigin`
 * 自定义槽位先按精确键分（最长前缀无法区分同前缀的不同规则），未登记规则回落 `treasuryYield`。
 * 手动键靠 `moduleId` 才能认出是宏观解读，因此也只能在 `triggerOrigin` 里判。
 */
function macroResearchTriggerOrigin(input: Readonly<{
  triggerKey: string
  moduleId?: string | null
}>): AnalysisTriggerOrigin | undefined {
  const key = input.triggerKey.trim()
  if (
    (key === MACRO_RESEARCH_TRIGGER_KEYS.manualRefresh || key === MACRO_RESEARCH_TRIGGER_KEYS.manualInitial)
    && input.moduleId === MACRO_RESEARCH_MODULE_ID
  ) {
    return { category: 'macroReading', moduleId: MACRO_RESEARCH_MODULE_ID }
  }
  if (key.startsWith(MACRO_RESEARCH_TRIGGER_KEYS.ustRatesPrefix)) {
    return {
      category: key === MACRO_RESEARCH_TRIGGER_KEYS.policyPathRepricing ? 'ratePath' : 'treasuryYield',
      moduleId: MACRO_RESEARCH_MODULE_ID
    }
  }
  return undefined
}

export const macroResearchAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'macro-research',
    analysisKind: 'market',
    analysisId: MACRO_RESEARCH_MODULE_ID,
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: MACRO_RESEARCH_TRIGGER_KEYS.curveShift,
          category: 'treasuryYield',
          moduleId: MACRO_RESEARCH_MODULE_ID
        }),
        Object.freeze({
          prefix: MACRO_RESEARCH_TRIGGER_KEYS.policyPathRepricing,
          category: 'ratePath',
          moduleId: MACRO_RESEARCH_MODULE_ID
        }),
        Object.freeze({
          prefix: MACRO_RESEARCH_TRIGGER_KEYS.ustRatesPrefix,
          category: 'treasuryYield',
          moduleId: MACRO_RESEARCH_MODULE_ID
        }),
        Object.freeze({
          prefix: MACRO_RESEARCH_TRIGGER_KEYS.dailyMacro,
          category: 'macroDaily',
          moduleId: MACRO_RESEARCH_MODULE_ID
        })
      ]),
      triggerOrigin: macroResearchTriggerOrigin,
      readableNames: () => macroResearchReadableNames,
      caveats: () => macroResearchContextCaveats,
      contextMetrics: () => macroResearchContextMetrics,
      profiles: Object.freeze([
        Object.freeze({
          id: ustRatesProfile.id,
          triggerKeys: Object.freeze([MACRO_RESEARCH_TRIGGER_KEYS.ustRatesPrefix]),
          moduleIds: Object.freeze([MACRO_RESEARCH_MODULE_ID]),
          promptVersion: MACRO_RESEARCH_PROMPT_VERSION
        }),
        ...eventTradeProfileDeclarations
      ]),
      dialogue: Object.freeze({
        profiles: Object.freeze([ustRatesProfile]),
        // 每日宏观兜底也走辰龙自己的宏观解读六问（信号档已由 signal.ust-rates. 前缀映射）。
        triggerKeyProfilePrefixes: Object.freeze([
          Object.freeze({ prefix: MACRO_RESEARCH_TRIGGER_KEYS.dailyMacro, profileId: ustRatesProfile.id })
        ])
      }),
      agentRole: () => Object.freeze({
        agentId: MACRO_RESEARCH_DRAGON_AGENT_ID,
        // 辰龙角色行的 `zodiacKey` 是历史沿用名 `macro-calendar`（与 agentId `zodiac-dragon` 同一行），
        // 运行时按这个键解析 DSH 角色；分析档 id 仍是 `ust-rates`。
        roleKey: 'macro-calendar'
      })
    }),
    /** 第 3 批 base：四项齐（§4.1.14 裁定 C）。 */
    base: Object.freeze({
      matchTrigger: matchMacroResearchTrigger,
      buildPrompt: buildMacroResearchPrompt,
      buildSnapshot: buildMacroResearchSnapshot,
      buildWorkRecord: buildDragonWorkRecord,
      validateOutput: validateMacroResearchOutput
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
