import { describe, expect, it } from 'vitest'

import { ANALYSIS_RUN_JOB_SUFFIXES, analysisRunJobIdOf, analysisRunJobIds } from './jobIds'

describe('analysis-run job ids', () => {
  it('builds every analysis job id from the caller namespace and the declared suffix', () => {
    const ids = analysisRunJobIds('sample-namespace')
    expect(ids.freezeSnapshot).toBe(`sample-namespace.${ANALYSIS_RUN_JOB_SUFFIXES.freezeSnapshot}`)
    expect(ids.run).toBe('sample-namespace.runMarketAnalysis')
    expect(ids.dailyMacro).toBe('sample-namespace.dailyMacroAnalysis')
    expect(analysisRunJobIdOf('sample-namespace', 'run')).toBe(ids.run)
  })

  it('keeps the platform free of a hard-coded namespace', () => {
    expect(() => analysisRunJobIdOf('Sample Namespace', 'run')).toThrow('job-definition-namespace-invalid')
  })
})
