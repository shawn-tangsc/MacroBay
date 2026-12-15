import { describe, expect, it, vi } from 'vitest'

import type { MacroIndicatorDeviationFact } from '../macro-calendar/macroIndicatorDeviationFact'
import { createMetricDeviationAnalysisService } from './metricDeviationAnalysisService'
import {
  createInMemoryMetricDeviationAnalysisStorage,
  createMetricDeviationAnalysisStore
} from './metricDeviationAnalysisStore'

const fact: MacroIndicatorDeviationFact = {
  metricKey: 'US.CORE_PCE.SA.YOY' as MacroIndicatorDeviationFact['metricKey'],
  tier: 1,
  period: '2026-10',
  actual: '3.3%',
  consensus: '3.2%',
  consensusAsOf: '2026-11-26T00:40:00.000Z',
  direction: 'above',
  amount: 0.1,
  amountUnit: 'pp',
  amountDisplay: '+0.1pp'
}

const good = JSON.stringify({
  summary: '核心年率 3.3%，比预期高 +0.1pp。',
  rates: '对利率路径偏鹰。',
  riskAssets: '对风险资产偏空。'
})

function setup(responses: readonly string[]) {
  const store = createMetricDeviationAnalysisStore(createInMemoryMetricDeviationAnalysisStorage())
  const invoke = vi.fn(async () => ({ text: responses[Math.min(invoke.mock.calls.length - 1, responses.length - 1)]! }))
  const service = createMetricDeviationAnalysisService({
    store, invoke, now: () => '2026-11-27T00:00:00.000Z'
  })
  return { store, invoke, service }
}

describe('metricDeviationAnalysisService', () => {
  it('stores an analysed row on the first passing output', async () => {
    const { service, invoke } = setup([good])
    const result = await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(result.state).toBe('analysed')
    expect(result.row.key).toBeTypeOf('string')
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('内容没写偏离：**不重写、不回问**，按原文发布（新口径）', async () => {
    const bad = JSON.stringify({ summary: '核心年率高于预期。', rates: 'r', riskAssets: 'a' })
    const { service, invoke, store } = setup([bad])
    const result = await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(result.state).toBe('analysed')
    expect(store.list()).toHaveLength(1)
  })

  it('形状不过（没东西可发）才重写一次，然后 fact-only', async () => {
    const { service, invoke, store } = setup(['not json', 'still not json'])
    const result = await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(result.state).toBe('fact-only')
    expect(result.row.failureReason).toBe('shape-invalid')
    expect(store.list()).toHaveLength(1)
  })

  it('形状修好之后就发布（重写只治形状）', async () => {
    const { service, invoke } = setup(['not json', good])
    const result = await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(result.state).toBe('analysed')
  })

  it('数字对不上也不重写：正文照发，只留 note（读者看到原文）', async () => {
    const bad = JSON.stringify({ summary: '核心年率 3.3%，比预期高 +0.1pp，前值 2.9%。', rates: 'r', riskAssets: 'a' })
    const { service, invoke } = setup([bad])
    const result = await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(result.state).toBe('analysed')
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('never calls the model twice for the same period and direction', async () => {
    const { service, invoke } = setup([good])
    await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    const second = await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(second.reused).toBe(true)
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('treats a flipped direction as a new period-level case', async () => {
    const below = JSON.stringify({
      summary: '核心年率 3.3%，比预期低 −0.1pp。', rates: '对利率偏鸽。', riskAssets: '对风险资产偏多。'
    })
    const { service, invoke } = setup([good, below])
    await service.generate({ fact, metricLabel: '核心 PCE 年率' })
    const flipped = await service.generate({
      fact: { ...fact, direction: 'below', amountDisplay: '−0.1pp' }, metricLabel: '核心 PCE 年率'
    })
    expect(flipped.reused).toBe(false)
    expect(flipped.state).toBe('analysed')
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('records not-enabled without spending a model call', async () => {
    const { service, invoke } = setup([good])
    const notReady = createMetricDeviationAnalysisService({
      store: createMetricDeviationAnalysisStore(createInMemoryMetricDeviationAnalysisStorage()),
      invoke,
      now: () => '2026-11-27T00:00:00.000Z',
      enabled: () => false
    })
    const result = await notReady.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(result.state).toBe('fact-only')
    expect(result.row.failureReason).toBe('not-enabled')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('does not retry a fact-only row on the automatic path, but does when asked', async () => {
    /* 自动路径碰上失败就停：一条每次都失败的调用会在每个采集周期重烧一遍。重试留给人点。 */
    const store = createMetricDeviationAnalysisStore(createInMemoryMetricDeviationAnalysisStorage())
    const failing = createMetricDeviationAnalysisService({
      store, now: () => '2026-11-27T00:00:00.000Z',
      invoke: async () => { throw new Error('boom') }
    })
    const failed = await failing.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(failed.row.failureReason).toBe('model-error')

    const invoke = vi.fn(async () => ({ text: good }))
    const recovering = createMetricDeviationAnalysisService({
      store, invoke, now: () => '2026-11-27T01:00:00.000Z'
    })
    const again = await recovering.generate({ fact, metricLabel: '核心 PCE 年率' })
    expect(again.reused).toBe(true)
    expect(invoke).not.toHaveBeenCalled()

    const retried = await recovering.generate({ fact, metricLabel: '核心 PCE 年率', retry: true })
    expect(retried.state).toBe('analysed')
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})
