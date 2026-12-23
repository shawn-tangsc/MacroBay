import { describe, expect, it } from 'vitest'

import { sanitizeSummary } from './marketAnalysisTimelineSanitizers'

const summaryWithout = (conclusion: Readonly<Record<string, unknown>>): Record<string, unknown> => ({
  id: 'mi-as-dog', schemaVersion: 3, analysisKind: 'market', analysisRunId: 'mi-ar-dog',
  eventGroupId: 'mi-eg-dog', version: 1, proseLanguage: 'zh-CN',
  conclusion,
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['e1'],
  createdAt: '2026-12-24T00:00:00.000Z'
})

const conclusionBase = {
  summary: '别追多。', change: '本次变化。', causalChain: '起因 → 机制。',
  conditions: [], macro: null, evidenceStrength: null, dataGaps: []
}

describe('sanitizeSummary：没有方向题的档', () => {
  it('conclusion 不带 direction 时仍可读，结果里也不出现 direction', () => {
    const cleaned = sanitizeSummary(summaryWithout(conclusionBase))
    expect(cleaned).toBeDefined()
    expect(cleaned?.conclusion).toBeDefined()
    expect('direction' in (cleaned?.conclusion ?? {})).toBe(false)
  })

  it('带合法 direction 的老记录照旧读出来；脏值仍拒收', () => {
    const kept = sanitizeSummary(summaryWithout({ ...conclusionBase, direction: 'bearish' }))
    expect(kept?.conclusion?.direction).toBe('bearish')
    expect(sanitizeSummary(summaryWithout({ ...conclusionBase, direction: 'sideways' }))).toBeUndefined()
  })
})
