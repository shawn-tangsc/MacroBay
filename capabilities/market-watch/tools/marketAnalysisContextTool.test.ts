import { afterEach, describe, expect, it } from 'vitest'

import {
  handleGetMarketAnalysisContext,
  setMarketAnalysisContextToolReader
} from './marketAnalysisContextTool'

afterEach(() => setMarketAnalysisContextToolReader(undefined))

describe('get_market_analysis_context 能力工具', () => {
  it('未注入产品读模型时返回 unavailable', async () => {
    await expect(handleGetMarketAnalysisContext({ eventGroupId: 'g1', asOf: '2026-12-20T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', errorCode: 'market-analysis-context-query-unavailable' })
  })

  it('可用结果去掉给模型看的来源 URL，冻结快照字段不受影响', async () => {
    setMarketAnalysisContextToolReader(async () => ({
      state: 'available',
      facts: [{ factId: 'f1', value: 1, sourceUrl: 'https://example.invalid/a' }],
      evidenceRefs: [{ evidenceRefId: 'e1', sourceUrl: 'https://example.invalid/a' }]
    }))
    const result = await handleGetMarketAnalysisContext({ eventGroupId: 'g1', asOf: '2026-12-20T00:00:00.000Z' }) as {
      state: string
      facts: Record<string, unknown>[]
      evidenceRefs: Record<string, unknown>[]
    }
    expect(result.state).toBe('available')
    expect(result.facts[0]).toEqual({ factId: 'f1', value: 1 })
    expect(result.evidenceRefs[0]).toEqual({ evidenceRefId: 'e1' })
  })

  it('不可用结果原样返回', async () => {
    setMarketAnalysisContextToolReader(async () => ({ state: 'unavailable', errorCode: 'missing-context' }))
    await expect(handleGetMarketAnalysisContext({ eventGroupId: 'g1', asOf: '2026-12-20T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', errorCode: 'missing-context' })
  })
})
