import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { derivativesActorDeclaration } from '../contracts/workLogActorDeclaration'
import {
  analysisWorkLogReadingsFromFacts,
  analysisWorkLogRunContent
} from '../store/analysisWorkLogContentOfRun'
import { positioningJudgementFromFacts } from './positioningJudgement'

const POSITIONING_MODULES = new Set(['open-interest', 'funding-rate'])

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与产品旧路径 `analysisWorkLogContentOfRun` 同一份读数解析与缺口归一化：
 * 读数只取这次运行自己的快照事实，结论只用这次运行自己的 `conclusion.summary`；
 * 不属于本能力的模块返回 `undefined`。写库、W2/W3 写点、trigger 账本键选择仍由平台/装配负责。
 */
export function buildPositioningWorkRecord(
  input: AnalysisWorkRecordContext
): AnalysisWorkRecordHook | undefined {
  const moduleId = input.run.moduleId ?? ''
  if (!POSITIONING_MODULES.has(moduleId)) return undefined
  const titleKey = derivativesActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  const output = input.output as { conclusion?: { summary?: unknown } } | null | undefined
  const summary = typeof output?.conclusion?.summary === 'string' && output.conclusion.summary.trim() !== ''
    ? output.conclusion.summary
    : undefined
  const judgement = positioningJudgementFromFacts({
    facts: input.snapshot.facts,
    ...(typeof input.run.triggerKey === 'string' ? { triggerKey: input.run.triggerKey } : {}),
    asOf: input.snapshot.asOf
  })
  const content = analysisWorkLogRunContent({
    moduleId,
    readings: analysisWorkLogReadingsFromFacts(input.snapshot.facts),
    ...(judgement === undefined ? {} : { judgement }),
    ...(summary === undefined ? {} : { conclusion: { summary } })
  })
  return Object.freeze({
    actorKey: derivativesActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    titleParams: content.titleParams,
    moduleId,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: content.payload
  })
}
