import type {
  AnalysisCapabilityHookContribution,
  AnalysisContextCaveat,
  AnalysisContextMetric,
} from '@platform/ai/analysis-run/contracts/hooks'

import { EVENT_WATCH_OX_AGENT_ID } from '../agents/roles'
import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../contracts/calendarFactMetrics'
import { eventWatchAnalysisVocabulary } from './analysisVocabulary'
import { calendarEventProfile } from './calendarProfile'
import { calendarEventQuestionSet } from './calendarQuestions'
import { calendarContentChecks } from './calendarContentChecks'
import { buildCalendarEventSnapshot } from './calendarSnapshot'
import { calendarSelfReview, validateCalendarEventOutput } from './calendarValidate'
import { buildCalendarEventWorkRecord } from './calendarWorkRecord'
import {
  buildCalendarEventPrompt,
  CALENDAR_ANALYSIS_MODULE_ID,
  CALENDAR_REFRESH_TRIGGER_KEY,
  CALENDAR_SIGNAL_TRIGGER_PREFIX,
  eventWatchReadableNames,
  matchCalendarEventTrigger
} from './calendarBase'

/** 日历刷新触发键（精确键）与日历发布信号触发键前缀；分类口径与 triggerOriginOf 的 macroRelease 一致。 */
export {
  CALENDAR_ANALYSIS_MODULE_ID,
  CALENDAR_REFRESH_TRIGGER_KEY,
  CALENDAR_SIGNAL_TRIGGER_PREFIX
} from './calendarBase'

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

/**
 * event-watch 的能力分析钩子贡献。
 *
 * 槽位：触发键声明、可读名词表、上下文限制/读数指标、日历发布内容校验、档位表、
 * 对话档位与署名角色；base 交齐 `matchTrigger` / `buildPrompt`（`calendarBase.ts`）、
 * `buildSnapshot`（`calendarSnapshot.ts`，未配置运行时抛 `analysis-read-runtime-unconfigured`）与
 * `validateOutput` / `selfReview`（`calendarValidate.ts`）、`buildWorkRecord`（`calendarWorkRecord.ts`）。
 *
 * 未接的槽位：
 * - `selfReview`：日历档没有专属自审回合，槽位显式返回 undefined（不阻断发布）；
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
      selfReview: calendarSelfReview,
      agentRole: () => Object.freeze({
        agentId: EVENT_WATCH_OX_AGENT_ID,
        roleKey: 'calendarBroadcast'
      })
    }),
    /** 第 3 批 base：触发、提示词、快照与输出校验均已交。 */
    base: Object.freeze({
      matchTrigger: matchCalendarEventTrigger,
      buildPrompt: buildCalendarEventPrompt,
      buildSnapshot: buildCalendarEventSnapshot,
      buildWorkRecord: buildCalendarEventWorkRecord,
      validateOutput: validateCalendarEventOutput
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
