import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { macroResearchActorDeclaration } from '../contracts/workLogActorDeclaration'
import {
  dragonWorkLogContentOf,
  type DragonWorkLogConclusion,
  type DragonWorkLogFact
} from '../store/dragonWorkLogContent'

/** 从平台快照事实取本线内容函数要的读数形状（不造数，只过手 metric/value/unit）。 */
function logFactsOf(facts: readonly unknown[]): readonly DragonWorkLogFact[] {
  return facts.flatMap((entry): DragonWorkLogFact[] => {
    if (entry === null || typeof entry !== 'object') return []
    const fact = entry as Record<string, unknown>
    if (typeof fact.metric !== 'string') return []
    const value = typeof fact.value === 'number' || typeof fact.value === 'string' ? fact.value : null
    return [{
      metric: fact.metric,
      value,
      ...(typeof fact.unit === 'string' ? { unit: fact.unit } : {})
    }]
  })
}

/** 从这次运行自己的输出里取结论：先 conclusion.summary / conclusion.macro，四段式期待兜底。 */
function logConclusionOf(output: unknown): DragonWorkLogConclusion {
  if (output === null || typeof output !== 'object') return {}
  const record = output as Record<string, unknown>
  const conclusion = record.conclusion !== null && typeof record.conclusion === 'object'
    ? record.conclusion as Record<string, unknown>
    : undefined
  const narrative = record.sessionNarrative !== null && typeof record.sessionNarrative === 'object'
    ? record.sessionNarrative as Record<string, unknown>
    : undefined
  const summary = conclusion?.summary
  const macro = conclusion?.macro
  const expectation = narrative?.expectation
  return {
    ...(typeof summary === 'string' ? { summary } : {}),
    ...(typeof macro === 'string' ? { macro } : typeof expectation === 'string' ? { macro: expectation } : {})
  }
}

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与旧 `dragonWorkLogContentOfRun` 同一份对象/摘要（`dragonWorkLogContentOf` 一处）：
 * 读数只取本次快照、结论只取本次输出；非辰龙触发/模块返回 `undefined`，不替别人的记录编内容。
 * 写库、W2/W3 写点、workKey/账本身份拼装仍由平台/装配负责。
 */
export function buildDragonWorkRecord(input: AnalysisWorkRecordContext): AnalysisWorkRecordHook | undefined {
  const moduleId = input.run.moduleId ?? null
  const content = dragonWorkLogContentOf({
    triggerKey: input.run.triggerKey,
    moduleId,
    facts: logFactsOf(input.snapshot.facts),
    conclusion: logConclusionOf(input.output)
  })
  if (content === undefined) return undefined
  const titleKey = macroResearchActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  return Object.freeze({
    actorKey: macroResearchActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    titleParams: content.titleParams,
    moduleId,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: content.payload
  })
}
