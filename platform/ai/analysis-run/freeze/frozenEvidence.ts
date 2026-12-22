import type { EvidenceSnapshot, SnapshotChange } from '../contracts/analysisEvidence'
import type { AnalysisProseLanguage } from '../contracts/analysisOutput'

export type FrozenEvidenceResult<
  TSnapshot extends EvidenceSnapshot = EvidenceSnapshot,
  TFocus = unknown
> =
  | Readonly<{
    state: 'ready'
    snapshot: TSnapshot
    withChange: TSnapshot & { change: SnapshotChange }
    facts: TSnapshot['facts']
    changeValues?: readonly number[]
    trigger?: TSnapshot['trigger']
    triggerFocus: TFocus
    proseLanguage?: AnalysisProseLanguage
  }>
  | Readonly<{ state: 'failed'; failureCode: 'analysis-snapshot-changed' | 'analysis-missing-evidence' }>

export type FrozenEvidenceHooks<TSnapshot extends EvidenceSnapshot = EvidenceSnapshot, TFocus = unknown> = Readonly<{
  withSnapshotChange: (snapshot: TSnapshot, previous: readonly TSnapshot[]) => TSnapshot & { change: SnapshotChange }
  changeValuesForPrompt: (change: SnapshotChange | undefined, language: AnalysisProseLanguage) => readonly number[] | undefined
  resolveTriggerFocus: (snapshot: TSnapshot & { change: SnapshotChange }) => TFocus
}>

/**
 * 这一跑真正冻结给模型的那份证据：快照 + 变更记录 + 语言；哈希必须与运行记录一致，
 * 事实必须是引用能落到本快照的那一批。领域侧的变更渲染/焦点由 hooks 提供。
 */
export async function frozenEvidenceForRun<TSnapshot extends EvidenceSnapshot, TFocus>(
  input: Readonly<{
    run: Readonly<{ snapshotId: string; snapshotHash: string; eventGroupId: string }>
    repository: Readonly<{
      getSnapshot?: (id: string) => TSnapshot | undefined
      listSnapshots?: (eventGroupId: string) => readonly TSnapshot[]
    }>
    getLanguage?: () => Promise<AnalysisProseLanguage> | AnalysisProseLanguage
  }>,
  hooks: FrozenEvidenceHooks<TSnapshot, TFocus>
): Promise<FrozenEvidenceResult<TSnapshot, TFocus>> {
  const snapshot = input.repository.getSnapshot?.(input.run.snapshotId)
    ?? input.repository.listSnapshots?.(input.run.eventGroupId).find(value => value.id === input.run.snapshotId)
  if (!snapshot || snapshot.snapshotHash !== input.run.snapshotHash) {
    return { state: 'failed', failureCode: 'analysis-snapshot-changed' }
  }
  const withChange = hooks.withSnapshotChange(snapshot, input.repository.listSnapshots?.(input.run.eventGroupId) ?? [])
  const evidenceIds = new Set(withChange.evidenceRefs.map(ref => ref.evidenceRefId))
  const facts = withChange.facts.filter(fact => fact.evidenceRefId && evidenceIds.has(fact.evidenceRefId)) as TSnapshot['facts']
  if (!facts.length) return { state: 'failed', failureCode: 'analysis-missing-evidence' }
  const proseLanguage = input.getLanguage === undefined ? undefined : await input.getLanguage()
  const change = withChange.change
  const changeValues = hooks.changeValuesForPrompt(change, proseLanguage ?? 'zh-CN')
  return {
    state: 'ready',
    snapshot,
    withChange,
    facts,
    ...(changeValues === undefined ? {} : { changeValues }),
    ...(withChange.trigger ? { trigger: withChange.trigger } : {}),
    triggerFocus: hooks.resolveTriggerFocus(withChange),
    proseLanguage
  }
}
