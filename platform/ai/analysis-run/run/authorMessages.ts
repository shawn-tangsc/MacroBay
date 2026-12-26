import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisPromptSpec } from '../contracts/hooks'
import type { AnalysisAuthorRole } from './role'

/**
 * DSH 生肖作者的任务消息：平台只负责把当前运行、冻结证据与上下文拼成作者任务。
 * 角色解析与「上一个盘口」读取由装配方注入（平台不认识具体生肖或行情领域）。
 */
export type AnalysisAuthorMessagesInput = Readonly<{
  runRecord: AnalysisRun
  authorInvocation?: { buildMessages?: (input: unknown) => readonly StructuredModelMessage[] } | undefined
  frozen: Readonly<{
    withChange: EvidenceSnapshot & { change?: unknown }
    proseLanguage?: 'zh-CN' | 'en-US' | undefined
  }>
  context: Readonly<{
    newsRule?: Readonly<{ rule: string }> | undefined
    isSessionOpenRun: boolean
  }>
  /**
   * 该档的提示词材料（`hooks.buildPrompt` 的结果）：把 `profileId` / `outputContract` / `sections`
   * 透传给 DSH 作者任务消息（新 profile 的契约正文由能力给出，平台不 import 能力）。
   */
  promptSpec?: AnalysisPromptSpec | undefined
  deps: Readonly<{
    repository: Readonly<{
      listRuns?: () => readonly AnalysisRun[]
      getSnapshot?: (id: string) => EvidenceSnapshot | undefined
    }>
    timeZone: () => string
  }>
  roleForTrigger: (triggerKey: string | undefined, moduleId?: string | null) => AnalysisAuthorRole | undefined
  previousSessionOf?: (
    current: Readonly<{ id: string; triggerKey: string; queuedAt: string; moduleId?: string | null }>,
    runs: readonly AnalysisRun[],
    snapshotOf: (snapshotId: string) => Readonly<{
      asOf: string
      facts: readonly Readonly<{ metric: string; value: unknown; unit: string | null; observedAt: string | null }>[]
    }> | undefined
  ) => Readonly<{ triggerKey: string; asOf: string; readings: readonly unknown[] }> | undefined
}>

export function buildAuthorMessages(
  input: AnalysisAuthorMessagesInput
): readonly StructuredModelMessage[] | undefined {
  const dshMessages = input.authorInvocation?.buildMessages
  if (dshMessages === undefined) return undefined
  const { runRecord, frozen, context, deps } = input
  const { withChange } = frozen
  const role = input.roleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)
  const slot = /^schedule\.(asia|europe|us)\.open$/u.exec(runRecord.triggerKey)?.[1]
  return dshMessages({
    task: {
      role: role?.zodiacKey ?? 'unknown',
      ...(input.promptSpec?.profileId === undefined ? {} : { profileId: input.promptSpec.profileId }),
      ...(slot === undefined ? {} : { slot }),
      asOf: withChange.asOf,
      ...(withChange.dataCutoff === undefined ? {} : { dataCutoff: withChange.dataCutoff }),
      language: frozen.proseLanguage ?? 'zh-CN',
      timeZone: deps.timeZone(),
      trigger: runRecord.triggerKey
    },
    facts: withChange.facts ?? [],
    evidenceRefs: withChange.evidenceRefs ?? [],
    ...(context.newsRule === undefined ? {} : { taskRules: [context.newsRule.rule] }),
    ...(input.promptSpec?.outputContract === undefined ? {} : { outputContract: input.promptSpec.outputContract }),
    ...(input.promptSpec?.sections === undefined ? {} : { sections: input.promptSpec.sections }),
    ...(context.isSessionOpenRun && deps.repository.listRuns !== undefined && deps.repository.getSnapshot !== undefined
      && input.previousSessionOf !== undefined
      ? (() => {
        const previous = input.previousSessionOf!(
          { id: runRecord.id, triggerKey: runRecord.triggerKey, queuedAt: runRecord.queuedAt, moduleId: runRecord.moduleId ?? null },
          deps.repository.listRuns!(),
          (id) => {
            const snap = deps.repository.getSnapshot!(id)
            return snap === undefined
              ? undefined
              : {
                ...snap,
                facts: snap.facts.map(f => ({ metric: f.metric, value: f.value, unit: f.unit, observedAt: f.observedAt }))
              }
          }
        )
        return previous === undefined ? {} : { previousSession: previous }
      })()
      : {})
  })
}
