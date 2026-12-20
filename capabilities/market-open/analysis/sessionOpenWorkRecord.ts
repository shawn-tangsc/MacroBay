import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { roosterActorDeclaration } from '../records/roosterRecord'
import { sessionOpenRowPayload } from '../records/sessionOpenRowContent'
import { sessionOpenWorkLogSummary } from '../records/sessionOpenWorkLog'
import { isSessionOpenTrigger } from './sessionOpenPlanRule'

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与内容 provider `sessionOpenWorkLogRunContentProvider` 同一份 payload 口径：对象/摘要只取
 * 本次运行自己的 `sessionNarrative` 前两段（现场取不到就不写摘要），场次与排队时刻取运行行；
 * 写库、链身份与标题对象推导仍由平台/装配负责。非盘口触发返回 `undefined`。
 */
export function buildSessionOpenWorkRecord(
  input: AnalysisWorkRecordContext
): AnalysisWorkRecordHook | undefined {
  if (!isSessionOpenTrigger(input.run.triggerKey)) return undefined
  const titleKey = roosterActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  const output = input.output !== null && typeof input.output === 'object'
    ? input.output as { sessionNarrative?: unknown }
    : undefined
  const narrative = output?.sessionNarrative !== null && typeof output?.sessionNarrative === 'object'
    ? output.sessionNarrative as Readonly<Record<string, unknown>>
    : undefined
  const summary = sessionOpenWorkLogSummary(narrative)
  const content = sessionOpenRowPayload({
    triggerKey: input.run.triggerKey,
    queuedAt: input.run.queuedAt,
    ...(summary === undefined ? {} : { summary })
  })
  if (content === undefined) return undefined
  return Object.freeze({
    actorKey: roosterActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    moduleId: input.run.moduleId ?? null,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: content.payload
  })
}
