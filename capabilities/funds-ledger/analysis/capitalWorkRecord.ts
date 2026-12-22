import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { fundsLedgerActorDeclaration } from '../contracts/workLogActorDeclaration'
import { capitalWorkLogContent } from './capitalWorkLogContent'
import { capitalWorkLogFactsOf, isCapitalWorkLogRun } from './capitalWorkLogContentOfRun'

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与旧 DB 路径 `capitalWorkLogContentOfRun` 同一份投影（`capitalWorkLogContent` 一处）：
 * 只认 `moduleId = capital / etf-flows` 或 `signal.capital.*` 的运行；读数只取本次快照事实，
 * 不造数、不替别的线编内容。写库、workKey/账本身份拼装仍由平台/装配负责；非本线返回
 * `undefined`，不认领别人的记录。
 */
export function buildCapitalWorkRecord(
  input: AnalysisWorkRecordContext
): AnalysisWorkRecordHook | undefined {
  const triggerKey = input.run.triggerKey ?? ''
  const moduleId = input.run.moduleId ?? ''
  if (!isCapitalWorkLogRun(moduleId, triggerKey)) return undefined
  const facts = capitalWorkLogFactsOf(input.snapshot.facts)
  if (facts === undefined) return undefined
  const content = capitalWorkLogContent({ triggerKey, facts })
  const titleKey = fundsLedgerActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  return Object.freeze({
    actorKey: fundsLedgerActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    titleParams: content.titleParams,
    moduleId: input.run.moduleId ?? null,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: content.payload
  })
}
