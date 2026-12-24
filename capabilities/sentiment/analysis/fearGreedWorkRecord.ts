import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { sentimentActorDeclaration } from '../contracts/workLogActorDeclaration'
import { fearGreedWorkLogContentOfReadings } from './fearGreedWorkLogContentOfRun'

const FEAR_GREED_MODULE_ID = 'fear-greed'

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与运行级内容读口 `fearGreedWorkLogContentOfRun` 共用 `fearGreedWorkLogContentOfReadings`
 * 一份对象/摘要拼法：读数只取本次快照事实（运行级读口读的是同一份
 * `mi_analysis_snapshots.facts_json`），判断只取本次输出
 * `sessionNarrative.expectation` 的首句（取不到就不写，不拿规则拼）。
 * 不属于寅虎模块的运行返回 `undefined`，不替别人的记录编内容；写库、W2/W3 写点与
 * workKey/账本身份拼装仍由平台/装配负责。
 */
export function buildFearGreedWorkRecord(
  input: AnalysisWorkRecordContext
): AnalysisWorkRecordHook | undefined {
  const moduleId = input.run.moduleId ?? null
  if (moduleId !== FEAR_GREED_MODULE_ID) return undefined
  const output = input.output !== null && typeof input.output === 'object' && !Array.isArray(input.output)
    ? input.output as Readonly<Record<string, unknown>>
    : {}
  const content = fearGreedWorkLogContentOfReadings({
    facts: input.snapshot.facts,
    sessionNarrative: output.sessionNarrative
  })
  const titleKey = sentimentActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  return Object.freeze({
    actorKey: sentimentActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    titleParams: content.titleParams,
    moduleId,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: content.payload
  })
}
