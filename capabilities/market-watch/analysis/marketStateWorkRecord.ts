import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import { marketWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import { marketStateRunWorkLogContentOf } from '../store/marketStateWorkLogContentOfRun'

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与旧 `marketStateWorkLogContentOfRun` 同一份投影（`marketStateRunWorkLogContentOf` 一处）：
 * 只认 `moduleId = 'market-state'` 的运行；对象取触发键映射的规则读者名，摘要优先取
 * `sessionNarrative.previous/judgement`，没有才退回 `conclusion.change/summary`。
 * 写库、W1–W3 写点与 workKey/账本身份拼装仍由平台/装配负责。
 */
export function buildMarketStateWorkRecord(
  input: AnalysisWorkRecordContext
): AnalysisWorkRecordHook | undefined {
  const moduleId = input.run.moduleId ?? null
  if (moduleId !== 'market-state') return undefined
  const payload = input.output
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const content = marketStateRunWorkLogContentOf({
    moduleId,
    triggerKey: input.run.triggerKey,
    payload: payload as Readonly<Record<string, unknown>>
  })
  if (content === undefined) return undefined
  const titleKey = marketWatchActorDeclaration.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  return Object.freeze({
    actorKey: marketWatchActorDeclaration.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    ...(Object.keys(content.titleParams).length === 0 ? {} : { titleParams: content.titleParams }),
    moduleId,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: content.payload
  })
}
