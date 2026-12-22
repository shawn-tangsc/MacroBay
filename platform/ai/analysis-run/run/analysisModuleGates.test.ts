import { afterEach, describe, expect, it } from 'vitest'

import {
  configureAnalysisModuleGates,
  configuredAnalysisModuleGates,
  moduleGateFor,
  resetAnalysisModuleGatesForTests
} from './analysisModuleGates'

afterEach(() => {
  resetAnalysisModuleGatesForTests()
})

describe('configured analysis module gates', () => {
  it('throws a named error before the assembly configures the table', () => {
    expect(() => moduleGateFor('signal.alpha.rule')).toThrow('analysis-run: analysis-module-gates-not-configured')
    expect(() => configuredAnalysisModuleGates()).toThrow('analysis-run: analysis-module-gates-not-configured')
  })

  it('routes by the configured trigger-key parser and passes through modules without a gate', () => {
    configureAnalysisModuleGates({
      modules: ['alpha', 'beta'],
      contributions: [],
      moduleIdOf: (triggerKey) => triggerKey.split('.')[1]
    })
    const gates = configuredAnalysisModuleGates()
    expect(Object.keys(gates).sort()).toEqual(['alpha', 'beta'])
    expect(moduleGateFor('signal.alpha.rule')?.({ triggerKey: 'signal.alpha.rule', asOf: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ decision: 'queued' })
    expect(moduleGateFor('manual.refresh')).toBeUndefined()
    expect(moduleGateFor('signal.gamma.rule')).toBeUndefined()
  })
})
