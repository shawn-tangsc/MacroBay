import { describe, expect, it } from 'vitest'

import type { AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'

import { validatePositioningOutput } from './positioningBase'
import { positioningProfile } from './positioningProfile'

const snapshot = {
  id: 'mi-snapshot-dog', schemaVersion: 3, eventGroupId: 'mi-eg-dog',
  asOf: '2026-12-24T00:00:00.000Z', dataCutoff: '2026-12-24T00:00:00.000Z', snapshotHash: 'hash-dog',
  profileId: positioningProfile.id,
  facts: [{
    factId: 'mi-fact-oi', evidenceRefId: 'mi-ev-oi', metric: 'open-interest-change-24h-pct', value: 4.8, unit: 'percent',
    domain: 'derivatives', subject: 'BTC', sourceId: 'binance-futures-positioning', sourceLabel: 'Binance',
    observedAt: '2026-12-24T00:00:00.000Z', asOf: '2026-12-24T00:00:00.000Z', freshness: 'fresh',
    confidence: 1, comparability: 'comparable'
  }],
  missingDomains: [], caveats: [],
  evidenceRefs: [{
    evidenceRefId: 'mi-ev-oi', sourceId: 'binance-futures-positioning', sourceLabel: 'Binance', itemId: null,
    occurredAt: '2026-12-24T00:00:00.000Z', publishedAt: '2026-12-24T00:00:00.000Z',
    detectedAt: '2026-12-24T00:00:00.000Z', computedAt: null, visibleAt: '2026-12-24T00:00:00.000Z', excerptHash: 'hash'
  }],
  sourceHealth: [], createdAt: '2026-12-24T00:00:00.000Z', policyVersion: 'v1'
}

const contextOf = (output: unknown): AnalysisValidateContext => ({
  run: {
    id: 'mi-ar-dog', analysisKind: 'market', triggerKey: 'signal.open-interest.oi-liquidation-proxy',
    moduleId: 'open-interest', queuedAt: '2026-12-24T00:00:00.000Z', eventGroupId: 'mi-eg-dog'
  } as never,
  now: '2026-12-24T00:00:00.000Z',
  timeZone: 'Asia/Shanghai',
  snapshot: snapshot as never,
  output,
  getLanguage: async () => 'zh-CN'
} as never)

const conclusion = (direction?: string): Record<string, unknown> => ({
  ...(direction === undefined ? {} : { direction }),
  summary: '别追多，有多单的降杠杆。',
  change: 'BTC 持仓 24 小时上升。',
  causalChain: '杠杆回补推高价格。',
  conditions: [],
  macro: null,
  evidenceStrength: null,
  dataGaps: []
})

const direction = (horizon: string, value: string): Record<string, unknown> => ({
  horizon, direction: value, rationale: '基于本次证据。', confidence: 'medium', evidenceRefIds: ['mi-ev-oi']
})

const outputOf = (options: Readonly<{ direction?: string; directions?: unknown[] }>): Record<string, unknown> => ({
  conclusion: conclusion(options.direction),
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [],
  ...(options.directions === undefined ? {} : { directions: options.directions }),
  nextCatalysts: [], dataCaveats: [], evidenceRefs: ['mi-ev-oi']
})

describe('戌狗（无 chip 档）的模型输出校验', () => {
  it('不带 conclusion.direction 与顶层 directions 也能通过，不补方向、不落 undecided', async () => {
    const result = await validatePositioningOutput(contextOf(outputOf({})))
    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    const value = result.output as { conclusion: Record<string, unknown>; directions?: unknown }
    expect('direction' in value.conclusion).toBe(false)
    expect('directions' in value).toBe(false)
  })

  it('如果带方向字段，仍按五词闭集与完整三档校验', async () => {
    await expect(validatePositioningOutput(contextOf(outputOf({
      direction: 'bullish',
      directions: [direction('short', 'bullish'), direction('medium', 'range'), direction('long', 'bearish')]
    })))).resolves.toMatchObject({ ok: true })
    await expect(validatePositioningOutput(contextOf(outputOf({ direction: 'sideways' }))))
      .resolves.toMatchObject({ ok: false, detailCode: 'shape:conclusion' })
    await expect(validatePositioningOutput(contextOf(outputOf({
      directions: [direction('short', 'undecided'), direction('medium', 'range'), direction('long', 'bearish')]
    })))).resolves.toMatchObject({ ok: false, detailCode: 'analysis-direction-not-allowed' })
  })
})
