/**
 * 兼容包装：证据形状与校验机制在 `@capabilities/shared-contracts`；产品侧注入模块闭集与成员上限。
 */
import { newsBudgetLimits } from '@capabilities/intelligence'
import { moduleSignalPolicy, type ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { SignalEvidenceAdapter } from '@platform/ai/analysis-run/store/signalLedger'
import {
  isSignalWindow,
  moduleSignalEvidencePolicy as sharedEvidencePolicy,
  mostSevereSkippedEvidence as sharedMostSevereSkippedEvidence,
  parseSignalEvidence as sharedParseSignalEvidence,
  queuedSignalEvidence as sharedQueuedSignalEvidence,
  signalEvidenceJson as sharedSignalEvidenceJson,
  signalEvidenceMemberKeys as sharedSignalEvidenceMemberKeys,
  skippedSignalEvidence as sharedSkippedSignalEvidence,
  type ModuleSignalEvidenceOptions,
  type QueuedSignalEvidence,
  type QueuedSignalEvidenceEntry,
  type SignalEvidence,
  type SignalWithWindow as SharedSignalWithWindow,
  type SkippedSignalEvidence
} from '@capabilities/shared-contracts'

export const moduleSignalEvidencePolicy = Object.freeze({
  ...sharedEvidencePolicy,
  get maximumMemberKeys(): number { return newsBudgetLimits().memberKeys }
})

export type SignalWithWindow = SharedSignalWithWindow<ModuleSignalModuleId>
export type { QueuedSignalEvidence, QueuedSignalEvidenceEntry, SignalEvidence, SkippedSignalEvidence }

/** 证据解析的领域选项（模块闭集 + 一批成员上限）：由产品装配/调用方传给需要同一口径的能力。 */
export function signalEvidenceOptions(): ModuleSignalEvidenceOptions {
  return { maximumMemberKeys: newsBudgetLimits().memberKeys, allowedModules: moduleSignalPolicy.modules }
}

function evidenceOptions(): ModuleSignalEvidenceOptions {
  return signalEvidenceOptions()
}

export function skippedSignalEvidence(input: SignalWithWindow): SkippedSignalEvidence {
  return sharedSkippedSignalEvidence(input)
}

export function queuedSignalEvidence(inputs: readonly SignalWithWindow[]): QueuedSignalEvidence {
  return sharedQueuedSignalEvidence(inputs)
}

export function mostSevereSkippedEvidence(queued: QueuedSignalEvidence): SkippedSignalEvidence {
  return sharedMostSevereSkippedEvidence(queued)
}

export function signalEvidenceMemberKeys(evidence: SignalEvidence | null | undefined): readonly string[] {
  return sharedSignalEvidenceMemberKeys(evidence)
}

export function signalEvidenceJson(decision: string, evidence: SignalEvidence | null | undefined): string | null {
  return sharedSignalEvidenceJson(decision, evidence, evidenceOptions())
}

export function parseSignalEvidence(decision: string, raw: string | null | undefined): SignalEvidence | null {
  return sharedParseSignalEvidence(decision, raw, evidenceOptions())
}

export { isSignalWindow }

/** 把共享证据形状映射为平台读口认的结构形状（product 闭集与上限只在本包装里注入）。 */
export const moduleSignalEvidenceAdapter: SignalEvidenceAdapter = Object.freeze({
  parse(decision, raw) {
    const evidence = parseSignalEvidence(decision, raw)
    if (evidence === null) return null
    if ('signalCount' in evidence) {
      return {
        kind: 'queued',
        signals: evidence.signals.map(entry => ({
          ...(typeof entry.dedupeKey === 'string' && entry.dedupeKey.length > 0 ? { dedupeKey: entry.dedupeKey } : {}),
          values: entry.values
        }))
      }
    }
    return { kind: 'skipped', ...(evidence.dedupeKeys === undefined ? {} : { dedupeKeys: evidence.dedupeKeys }) }
  }
})
