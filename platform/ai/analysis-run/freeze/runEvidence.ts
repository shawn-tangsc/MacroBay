import type { AnalysisProseLanguage, EvidenceClaim } from '../contracts/analysisOutput'
import type { EvidenceSnapshot, SnapshotChange } from '../contracts/analysisEvidence'
import type { FrozenEvidenceHooks } from './frozenEvidence'
import { frozenEvidenceForRun as platformFrozenEvidenceForRun } from './frozenEvidence'

/** 校验器读的冻结证据摘要：事实、证据引用，以及变更摘要里印给模型看过的数字与触发指针。 */
export type FrozenAnalysisEvidence<TSnapshot extends EvidenceSnapshot = EvidenceSnapshot> = Readonly<{
  facts: readonly Pick<
    TSnapshot['facts'][number],
    'factId' | 'evidenceRefId' | 'metric' | 'domain' | 'subject' | 'comparability' | 'freshness' | 'value' | 'observedAt'
  >[]
  evidenceRefs: readonly Pick<EvidenceClaim, 'evidenceRefId'>[]
  changeValues?: readonly number[]
  trigger?: TSnapshot['trigger']
}>

export type FrozenRunEvidence<TSnapshot extends EvidenceSnapshot, TFocus> =
  | Readonly<{
    state: 'ready'
    snapshot: TSnapshot
    withChange: TSnapshot & { change: SnapshotChange }
    facts: TSnapshot['facts']
    frozenEvidence: FrozenAnalysisEvidence<TSnapshot>
    triggerFocus: TFocus
    proseLanguage: AnalysisProseLanguage | undefined
  }>
  | Readonly<{ state: 'failed'; failureCode: 'analysis-snapshot-changed' | 'analysis-missing-evidence' }>

/**
 * 一次运行的冻结证据：平台按注入的变更/词表/焦点钩子算完后，顺带把校验器要读的摘要形状整理好。
 * 领域回调（快照变更、词表、触发焦点）全由调用方注入，平台不认识能力或产品。
 */
export async function frozenRunEvidenceForRun<TSnapshot extends EvidenceSnapshot, TFocus>(
  input: Readonly<{
    run: Readonly<{ snapshotId: string; snapshotHash: string; eventGroupId: string }>
    repository: Readonly<{
      getSnapshot?: (id: string) => TSnapshot | undefined
      listSnapshots?: (eventGroupId: string) => readonly TSnapshot[]
    }>
    getLanguage?: () => Promise<AnalysisProseLanguage> | AnalysisProseLanguage
  }>,
  hooks: FrozenEvidenceHooks<TSnapshot, TFocus>
): Promise<FrozenRunEvidence<TSnapshot, TFocus>> {
  const result = await platformFrozenEvidenceForRun(input, hooks)
  if (result.state === 'failed') return result
  return {
    state: 'ready',
    snapshot: result.snapshot,
    withChange: result.withChange,
    facts: result.facts,
    frozenEvidence: {
      facts: result.facts,
      evidenceRefs: result.withChange.evidenceRefs,
      ...(result.changeValues === undefined ? {} : { changeValues: result.changeValues }),
      ...(result.trigger === undefined ? {} : { trigger: result.trigger })
    },
    triggerFocus: result.triggerFocus,
    proseLanguage: result.proseLanguage
  }
}
