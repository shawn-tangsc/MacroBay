import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { AgentFact, EvidenceSnapshot, SnapshotChange } from '@capabilities/briefing/browser'
import { frozenEvidenceForRun as frozenEvidenceForRunOnPlatform } from '@platform/ai/analysis-run/freeze/frozenEvidence'
import type { FrozenAnalysisEvidence } from './analysisOutputValidator'
import type { TriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import { isUnchangedSnapshot, printedChangeValuePairs, withSnapshotChange } from './snapshotChange'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'

export type FrozenRunEvidence =
  | Readonly<{
    state: 'ready'
    snapshot: EvidenceSnapshot
    withChange: EvidenceSnapshot & { change: SnapshotChange }
    facts: readonly AgentFact[]
    frozenEvidence: FrozenAnalysisEvidence
    triggerFocus: TriggerFocus
    proseLanguage: AppLanguage | undefined
  }>
  | Readonly<{ state: 'failed'; failureCode: 'analysis-snapshot-changed' | 'analysis-missing-evidence' }>

export async function frozenEvidenceForRun(input: Readonly<{
  run: Readonly<{ snapshotId: string; snapshotHash: string; eventGroupId: string }>
  repository: Readonly<{
    getSnapshot?: (id: string) => EvidenceSnapshot | undefined
    listSnapshots?: (eventGroupId: string) => readonly EvidenceSnapshot[]
  }>
  getLanguage?: () => Promise<AppLanguage> | AppLanguage
}>): Promise<FrozenRunEvidence> {
  const result = await frozenEvidenceForRunOnPlatform<EvidenceSnapshot, TriggerFocus>(input, {
    withSnapshotChange: (snapshot, previous) => withSnapshotChange(snapshot, previous),
    changeValuesForPrompt: (change, language) => changeValuesForPrompt(change as SnapshotChange | undefined, language as AppLanguage, {
      isUnchanged: isUnchangedSnapshot,
      printedValuePairs: (value, locale) => printedChangeValuePairs(value, analysisModelVocabulary, locale)
    }),
    resolveTriggerFocus: (snapshot) => resolveTriggerFocus(snapshot)
  })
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
    proseLanguage: result.proseLanguage as AppLanguage | undefined
  }
}
