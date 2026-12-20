import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AnalysisRun, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { previousSessionOf } from '@capabilities/market-open'
import { dshAnalysisRoleForTrigger } from '../analysis/analysisDshRoles'
import type { AnalysisRuntimeDeps } from './analysisRuntimeDeps'

/**
 * DSH 生肖作者的消息：产品装配仍把作者任务消息拼在行消息位置（旧产品驱动/Dsh 任务消息端口退场前保留）。
 * 调用方只传当前运行、冻结证据与产品仓库读口；不读写提示词旧模块。
 */
export function buildDshAuthorMessages(input: Readonly<{
  runRecord: AnalysisRun
  authorInvocation?: { buildMessages?: (input: unknown) => readonly StructuredModelMessage[] } | undefined
  frozen: Readonly<{
    withChange: EvidenceSnapshot & { change: unknown }
    proseLanguage?: 'zh-CN' | 'en-US' | undefined
  }>
  context: Readonly<{
    newsRule?: Readonly<{ rule: string }> | undefined
    isSessionOpenRun: boolean
  }>
  deps: Pick<AnalysisRuntimeDeps, 'repository' | 'timeZone'>
}>): readonly StructuredModelMessage[] | undefined {
  const dshMessages = input.authorInvocation?.buildMessages
  if (dshMessages === undefined) return undefined
  const { runRecord, frozen, context, deps } = input
  const { withChange } = frozen
  const role = dshAnalysisRoleForTrigger(runRecord.triggerKey, runRecord.moduleId ?? null)
  const slot = /^schedule\.(asia|europe|us)\.open$/u.exec(runRecord.triggerKey)?.[1]
  return dshMessages({
    task: {
      role: role?.zodiacKey ?? 'unknown',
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
    ...(context.isSessionOpenRun && deps.repository.listRuns !== undefined && deps.repository.getSnapshot !== undefined
      ? (() => {
        const previous = previousSessionOf(
          { id: runRecord.id, triggerKey: runRecord.triggerKey, queuedAt: runRecord.queuedAt, moduleId: runRecord.moduleId ?? null },
          deps.repository.listRuns!(),
          (id) => {
            const snap = deps.repository.getSnapshot!(id)
            return snap === undefined ? undefined : { asOf: snap.asOf, facts: snap.facts.map(f => ({ metric: f.metric, value: f.value, unit: f.unit, observedAt: f.observedAt })) }
          }
        )
        return previous === undefined ? {} : { previousSession: previous }
      })()
      : {})
  })
}
