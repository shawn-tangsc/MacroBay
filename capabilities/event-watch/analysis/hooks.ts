import type {
  AnalysisCapabilityHookContribution,
  AnalysisContentCheckResult,
  AnalysisContextCaveat,
  AnalysisContextMetric,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'

import { EVENT_WATCH_OX_AGENT_ID } from '../agents/roles'
import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../contracts/calendarFactMetrics'
import { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'
import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'
import { eventWatchAnalysisVocabulary } from './analysisVocabulary'
import { calendarEventProfile } from './calendarProfile'
import { calendarEventQuestionSet } from './calendarQuestions'
import {
  macroReleaseMissingFieldRule,
  macroReleaseTriggerFactsVerdict
} from './macroReleaseTriggerFacts'

/** 日历刷新触发键（精确键）与日历发布信号触发键前缀；分类口径与 triggerOriginOf 的 macroRelease 一致。 */
export const CALENDAR_REFRESH_TRIGGER_KEY = 'calendar.refresh'
export const CALENDAR_SIGNAL_TRIGGER_PREFIX = 'signal.macro-calendar.'
export const CALENDAR_ANALYSIS_MODULE_ID = 'macro-calendar'

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

const eventWatchReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(eventWatchAnalysisVocabulary.metric),
  subject: localizedZh(eventWatchAnalysisVocabulary.subject),
  eventName: localizedZh(eventWatchAnalysisVocabulary.eventName),
  lifecycleState: localizedZh(eventWatchAnalysisVocabulary.lifecycleState),
  caveat: localizedZh(eventWatchAnalysisVocabulary.caveat)
})

const calendarContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze(
  Object.keys(eventWatchAnalysisVocabulary.caveat).map(code => Object.freeze({ code }))
)

/** 日历事实指标（code + 可用事实集）：读者录入的档位与实际/预期/预期差同属一个指标口径。 */
const calendarMetricFamilies: Readonly<Record<string, readonly string[]>> = Object.freeze({
  [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual]: Object.freeze([
    MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.actual,
    MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredActual
  ]),
  [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.consensus]: Object.freeze([
    MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.consensus,
    MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredConsensus
  ]),
  [MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.surprise]: Object.freeze([
    MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.surprise,
    MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.readerEnteredSurprise
  ])
})

const calendarContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  Object.values(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS).map(code => Object.freeze({
    code,
    factIds: Object.freeze(calendarMetricFamilies[code] ?? [code])
  }))
)

type MacroReleaseOutput = Parameters<typeof macroReleaseTriggerFactsVerdict>[0]

/**
 * 日历发布的内容校验：发布档的论证区必须引用这场发布，三条读数（实际 / 预期 / 前值）要进
 * factId 位置。规则名与判据都在本包 `macroReleaseTriggerFacts`；这里只把它接到钩子槽位，
 * 只报规则与细节，不判成败。没有预期 / 快照里没有这场发布记「不适用」，不当作输出问题。
 */
function calendarContentChecks(input: AnalysisValidateContext): readonly AnalysisContentCheckResult[] {
  const results: AnalysisContentCheckResult[] = []
  const output = input.output as Readonly<{ nextCatalysts?: readonly Readonly<{ calendarEventKey?: string }>[] }> | null | undefined
  const catalysts = Array.isArray(output?.nextCatalysts) ? output.nextCatalysts : []
  if (catalysts.length > 0) {
    const calendarEventKeys = new Set(input.snapshot.facts
      .map(fact => fact.evidenceRefId)
      .filter((ref): ref is string => typeof ref === 'string' && ref.startsWith('macro-calendar:'))
      .map(ref => eventKeyOfEvidenceRef(ref))
      .filter((key): key is string => key !== null))
    if (catalysts.some(catalyst => typeof catalyst?.calendarEventKey === 'string' && !calendarEventKeys.has(catalyst.calendarEventKey))) {
      results.push(Object.freeze({ rule: analysisValidationRules.calendarEventKey }))
    }
  }
  const verdict = macroReleaseTriggerFactsVerdict(
    input.output as MacroReleaseOutput,
    input.snapshot.facts,
    {
      moduleId: input.run.moduleId ?? null,
      triggerKey: input.run.triggerKey,
      triggerEventKey: input.run.triggerEventKey ?? null
    }
  )
  if (verdict.kind === 'missing') {
    results.push(Object.freeze({ rule: macroReleaseMissingFieldRule, detail: verdict.detail }))
  }
  if (verdict.kind === 'not-applicable') {
    results.push(Object.freeze({
      rule: macroReleaseMissingFieldRule,
      notApplicable: Object.freeze([verdict.note])
    }))
  }
  return Object.freeze(results)
}

/**
 * event-watch 的能力分析钩子贡献（第 2 类批次）。
 *
 * 只提供槽位：触发键声明、可读名词表、上下文限制/读数指标、日历发布内容校验、档位表、
 * 对话档位与署名角色。完整钩子的必需方法（matchTrigger/buildPrompt/buildSnapshot/validateOutput）
 * 由后续批次补齐后，装配处再用 `mergeAnalysisHookSlots` 合并到同身份基础钩子上。
 *
 * 未接的槽位：
 * - `selfReview`：产品侧现有的自审回合是恐贪档（六路 legs + 四段）专用，日历档没有单独的自审；
 * - `decideRun` / 自定义 `triggerOrigin`：本批只交 `triggerKeys` 声明，触发门闸仍按现有链路。
 */
export const eventWatchAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'event-watch',
    analysisKind: 'market',
    analysisId: 'macro-calendar',
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: CALENDAR_REFRESH_TRIGGER_KEY,
          category: 'macroRelease',
          moduleId: CALENDAR_ANALYSIS_MODULE_ID
        }),
        Object.freeze({
          prefix: CALENDAR_SIGNAL_TRIGGER_PREFIX,
          category: 'macroRelease',
          moduleId: CALENDAR_ANALYSIS_MODULE_ID
        })
      ]),
      readableNames: () => eventWatchReadableNames,
      caveats: () => calendarContextCaveats,
      contextMetrics: () => calendarContextMetrics,
      contentChecks: calendarContentChecks,
      profiles: Object.freeze([
        Object.freeze({
          id: calendarEventProfile.id,
          triggerKeys: Object.freeze([CALENDAR_REFRESH_TRIGGER_KEY, CALENDAR_SIGNAL_TRIGGER_PREFIX]),
          moduleIds: Object.freeze([CALENDAR_ANALYSIS_MODULE_ID])
        })
      ]),
      dialogue: Object.freeze({
        profiles: Object.freeze([calendarEventQuestionSet.id])
      }),
      agentRole: () => Object.freeze({
        agentId: EVENT_WATCH_OX_AGENT_ID,
        roleKey: 'calendarBroadcast'
      })
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
