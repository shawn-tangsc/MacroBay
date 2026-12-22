import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '../contracts/analysisRun'
import { buildAnalysisSummary, type AnalysisRecordBuilderPolicy } from './recordBuilders'

const POLICY: AnalysisRecordBuilderPolicy = {
  summaryIdPrefix: 'mi-as-',
  predictionIdPrefix: 'mi-pr-',
  timelineIdPrefix: 'mi-tl-',
  summarySchemaVersion: 3,
  predictionSchemaVersion: 1,
  timelineSchemaVersion: 1,
  defaultTimelineTitle: '市场分析已生成',
  horizonMs: {
    '0-15m': 15 * 60_000,
    '15m-2h': 2 * 60 * 60_000,
    '2h-24h': 24 * 60 * 60_000,
    '1d-3d': 3 * 24 * 60 * 60_000
  }
}

const RUN = { id: 'mi-ar-1', analysisKind: 'market', eventGroupId: 'mi-eg-1' } as unknown as AnalysisRun
const OUTPUT = {
  conclusion: { direction: 'range', summary: '一句' },
  knownFacts: [],
  transmissionHypotheses: [],
  marketReaction: [],
  supportingEvidence: [],
  counterEvidence: [],
  scenarios: [
    {
      asset: 'BTC',
      horizon: '15m-2h',
      baseCase: '震荡',
      conditions: ['站上'],
      invalidation: { kind: 'fact', factId: 'f1', relation: 'below', statement: 'ETF 恢复净流入' },
      status: 'pending'
    }
  ],
  directions: [],
  nextCatalysts: [],
  dataCaveats: [],
  evidenceRefs: []
} as never

describe('结论 payload 携带失效条件（S5 §9.2）', () => {
  it('把 scenario 的失效条件按 asset × horizonEnd 写进摘要顶层 invalidation', () => {
    const createdAt = '2026-12-10T10:00:00.000Z'
    const summary = buildAnalysisSummary(RUN, OUTPUT, 1, createdAt, () => 'one', POLICY) as unknown as {
      invalidation?: readonly unknown[]
    }
    expect(summary.invalidation).toEqual([
      {
        asset: 'BTC',
        horizonEnd: '2026-12-10T12:00:00.000Z',
        text: 'ETF 恢复净流入'
      }
    ])
  })
})
