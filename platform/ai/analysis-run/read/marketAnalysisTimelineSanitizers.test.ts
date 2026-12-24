import { describe, expect, it } from 'vitest'

import { sanitizeSummary } from './marketAnalysisTimelineSanitizers'
import { readSessionNarrative } from './marketAnalysisSessionNarrativeRead'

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

describe('readSessionNarrative：单段 report 与旧四段并存', () => {
  it('只有 report 的记录可读，不补旧四段，kind 保留 positioning', () => {
    const read = readSessionNarrative({ report: 'BTC/ETH 都是新多，别追多。', kind: 'positioning' })
    expect(read?.report).toBe('BTC/ETH 都是新多，别追多。')
    expect(read?.kind).toBe('positioning')
    for (const legacy of ['previous', 'judgement', 'expectation', 'plan']) {
      expect(Object.hasOwn(read ?? {}, legacy), legacy).toBe(false)
    }
  })

  it('旧四段记录照旧读；quiet 短版与缺段坏记录行为不变', () => {
    const old = readSessionNarrative({
      previous: '钱在流出。', judgement: '两条腿同向。', expectation: '继续看 7 日。', plan: '先不动。', kind: 'capital'
    })
    expect(old).toMatchObject({
      previous: '钱在流出。', judgement: '两条腿同向。', expectation: '继续看 7 日。', plan: '先不动。', kind: 'capital'
    })
    const quiet = readSessionNarrative({ previous: '结论。', expectation: '观察。', quiet: true })
    expect(quiet).toMatchObject({ previous: '结论。', judgement: '', expectation: '观察。', plan: '', quiet: true })
    expect(readSessionNarrative({ previous: '缺了判断。', expectation: 'x', plan: 'y' })).toBeUndefined()
  })
})
