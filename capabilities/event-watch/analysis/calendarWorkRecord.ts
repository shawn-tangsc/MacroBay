import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { eventWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import { CALENDAR_ANALYSIS_MODULE_ID, matchCalendarEventTrigger } from './calendarBase'

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）——日历发布档的工作记录内容，只产内容不写库。
 *
 * 与切前 `runLogRowFor` 对日历运行写出的行同形：actor `zodiac-ox`、`run:<runId>`、标题键 `ox.aiAction`、
 * `detailRef.runId`。日历分析档旧路径没有 run-content provider（摘要/读数不在旧行里），所以这里
 * 同样不造 titleParams/payload；非日历触发返回 `undefined`，不替别的能力编内容。
 */
export function buildCalendarEventWorkRecord(
  input: AnalysisWorkRecordContext
): AnalysisWorkRecordHook | undefined {
  const matched = matchCalendarEventTrigger({
    triggerKey: input.run.triggerKey,
    moduleId: input.run.moduleId ?? undefined,
    triggerEventKey: input.run.triggerEventKey ?? undefined,
    analysisKind: input.run.analysisKind
  })
  if (matched === undefined || matched.analysisId !== CALENDAR_ANALYSIS_MODULE_ID) return undefined
  const titleKey = eventWatchActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  const moduleId = input.run.moduleId ?? null
  return Object.freeze({
    actorKey: eventWatchActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    moduleId,
    detailRef: Object.freeze({ runId: input.run.id })
  })
}
