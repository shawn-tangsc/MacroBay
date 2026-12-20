import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHookContribution } from '../contracts/hooks'
import {
  createAnalysisModuleGatesFromContributions,
  moduleGateForTrigger,
  type AnalysisModuleGateInput
} from './analysisModuleGates'

const contribution = (input: Readonly<{
  analysisId: string
  moduleId: string
  decideRun?: AnalysisCapabilityHookContribution['slots']['decideRun']
}>): AnalysisCapabilityHookContribution => ({
  capabilityId: input.analysisId,
  analysisKind: 'market',
  analysisId: input.analysisId,
  slots: {
    triggerKeys: [{ prefix: `signal.${input.moduleId}.`, category: 'signal', moduleId: input.moduleId }],
    ...(input.decideRun === undefined ? {} : { decideRun: input.decideRun })
  }
})

describe('platform module gates from hook contributions', () => {
  const gates = createAnalysisModuleGatesFromContributions<AnalysisModuleGateInput>({
    modules: ['gated', 'pass', 'ungated'],
    contributions: [
      contribution({
        analysisId: 'gated',
        moduleId: 'gated',
        decideRun: input => input.run.triggerKey.includes('skip')
          ? { kind: 'skip', reasonCode: 'not-now' }
          : { kind: 'proceed' }
      }),
      contribution({ analysisId: 'pass', moduleId: 'pass' })
    ]
  })

  it('calls the contribution decideRun with its identity and pass-throughs modules without a gate', () => {
    expect(gates.gated!({ triggerKey: 'signal.gated.skip', asOf: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ decision: 'skipped', reasonCode: 'not-now' })
    expect(gates.gated!({ triggerKey: 'signal.gated.run', asOf: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ decision: 'queued' })
    expect(gates.pass!({ triggerKey: 'signal.pass.x', asOf: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ decision: 'queued' })
    expect(gates.ungated!({ triggerKey: 'signal.ungated.x', asOf: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ decision: 'queued' })
  })

  it('resolves a gate by trigger-key module prefix and returns undefined for unknown modules', () => {
    const moduleIdOf = (triggerKey: string) => /^signal\.([^.]+)\./.exec(triggerKey)?.[1]
    const gate = moduleGateForTrigger('signal.gated.skip', moduleIdOf, gates)
    expect(gate?.({ triggerKey: 'signal.gated.skip', asOf: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ decision: 'skipped', reasonCode: 'not-now' })
    expect(moduleGateForTrigger('signal.unknown.x', moduleIdOf, gates)).toBeUndefined()
  })

  it('fails closed when a decideRun returns a promise (module gates are synchronous)', () => {
    const asyncGates = createAnalysisModuleGatesFromContributions<AnalysisModuleGateInput>({
      modules: ['later'],
      contributions: [contribution({
        analysisId: 'later',
        moduleId: 'later',
        decideRun: (async () => ({ kind: 'proceed' })) as never
      })]
    })
    expect(() => asyncGates.later!({ triggerKey: 'signal.later.x', asOf: '2026-01-01T00:00:00.000Z' }))
      .toThrow('analysis-module-gate-async-unsupported')
  })
})
