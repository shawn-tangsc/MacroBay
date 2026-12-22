import { describe, expect, it } from 'vitest'

import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { macroRatesSnapshotPublicPolicy } from '@capabilities/macro-research/browser'
import { createMacroRatesSnapshotQuery } from '@capabilities/macro-research'
import { registerMacroRatesIpc } from './registerMacroRatesIpc'
import type { MetricIntelligenceEvent } from '@capabilities/intelligence'

const now = Date.parse('2026-10-14T12:00:00.000Z')
const PRODUCT_ID = 'market-intelligence'

function event(overrides: Partial<MetricIntelligenceEvent> = {}): MetricIntelligenceEvent {
  return {
    metricEventId: 'metric-1', itemId: 'item-1', sourceId: 'fred-rates-liquidity',
    metricKey: 'US_10Y_YIELD', metricName: 'US 10Y Treasury Yield', metricKind: 'treasury-yield',
    actual: 5.24, previous: 5.22, unit: 'percent', period: '2026-10-09',
    releaseTime: '2026-10-09T00:00:00.000Z', comparisonBasis: 'period-change',
    surpriseDirection: 'up', metricVersion: 'metric-rest-api-v1', ...overrides
  }
}

function handler(metrics: MetricIntelligenceEvent[], clock = () => now) {
  const handlers = new Map<string, (payload: unknown) => unknown>()
  const register: ProductIpcRegistrar = (productId, method, registered) => { handlers.set(`${productId}:${method}`, registered) }
  const query = createMacroRatesSnapshotQuery({ listMetricEvents: () => metrics, now: clock })
  registerMacroRatesIpc(PRODUCT_ID, register, { snapshot: query.snapshot })
  return handlers.get(`market-intelligence:${macroRatesSnapshotPublicPolicy.method}`)!
}

describe('macro rates snapshot IPC', () => {
  it('answers the empty request with the sanitised daily readings', async () => {
    const result = await handler([event()])({})

    expect(result).toEqual({
      state: 'available', asOf: '2026-10-14T12:00:00.000Z', caveats: ['official-daily-close'],
      spreads: [],
      readings: [{
        seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5.24, previous: 5.22, period: '2026-10-09',
        window: [{ period: '2026-10-09', value: 5.24 }]
      }]
    })
  })

  it('answers empty, with the daily caveat, when the store has no FRED observation', async () => {
    expect(await handler([])({})).toEqual({
      state: 'empty', asOf: '2026-10-14T12:00:00.000Z', readings: [], spreads: [], caveats: ['official-daily-close']
    })
  })

  it.each([undefined, null, { asOf: '2026-10-14T12:00:00.000Z' }, { range: '24h' }, [], 'query'])(
    'rejects the non-empty request %o without touching the store', async payload => {
      let reads = 0
      const handlers = new Map<string, (payload: unknown) => unknown>()
      registerMacroRatesIpc(PRODUCT_ID, ((productId, method, registered) => { handlers.set(`${productId}:${method}`, registered) }) as ProductIpcRegistrar,
        { snapshot: () => { reads += 1; return { state: 'empty', asOf: new Date(now).toISOString(), readings: [], spreads: [], caveats: [] } } })

      expect(await handlers.get(`market-intelligence:${macroRatesSnapshotPublicPolicy.method}`)!(payload)).toEqual({ state: 'unavailable' })
      expect(reads).toBe(0)
    })

  it('collapses a failing query to unavailable rather than inventing a reading', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroRatesIpc(PRODUCT_ID, ((productId, method, registered) => { handlers.set(`${productId}:${method}`, registered) }) as ProductIpcRegistrar,
      { snapshot: () => { throw new Error('store-unavailable') } })

    expect(await handlers.get(`market-intelligence:${macroRatesSnapshotPublicPolicy.method}`)!({})).toEqual({ state: 'unavailable' })
  })

  it('refuses to publish a reading whose period is not an observation date', async () => {
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroRatesIpc(PRODUCT_ID, ((productId, method, registered) => { handlers.set(`${productId}:${method}`, registered) }) as ProductIpcRegistrar, {
      snapshot: () => ({
        state: 'available' as const, asOf: new Date(now).toISOString(), caveats: ['official-daily-close'],
        spreads: [],
        readings: [{
          seriesId: 'DGS10', metricKey: 'US_10Y_YIELD', actual: 5.24, period: 'today',
          window: [{ period: 'today', value: 5.24 }]
        }]
      })
    })

    expect(await handlers.get(`market-intelligence:${macroRatesSnapshotPublicPolicy.method}`)!({})).toEqual({ state: 'unavailable' })
  })
})

describe('macro rates IPC main-side trace', () => {
  it('logs handler entry and response under the shared marker, with the entry-to-response duration', async () => {
    const lines: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    const handlers = new Map<string, (payload: unknown) => unknown>()
    registerMacroRatesIpc(
      PRODUCT_ID,
      ((productId, method, registered) => { handlers.set(`${productId}:${method}`, registered) }) as ProductIpcRegistrar,
      { snapshot: () => ({ state: 'empty', asOf: new Date(now).toISOString(), readings: [], spreads: [], caveats: [] }) },
      { log: (level, event, fields) => { lines.push({ level, event, fields: fields ?? {} }) } }
    )
    const result = await handlers.get(`market-intelligence:${macroRatesSnapshotPublicPolicy.method}`)!({})

    expect(result).toMatchObject({ state: 'empty' })
    expect(lines.map((line) => line.event)).toEqual(['dashboard.read-trace', 'dashboard.read-trace'])
    expect(lines[0]?.fields).toMatchObject({
      marker: 'MI_DASHBOARD_READ_TRACE', card: 'ust-rates', phase: 'read-start', gate: 'open', side: 'main'
    })
    expect(lines[1]?.fields).toMatchObject({
      marker: 'MI_DASHBOARD_READ_TRACE', card: 'ust-rates', phase: 'read-settle', ok: true, reason: 'empty', side: 'main'
    })
    expect(typeof lines[1]?.fields.durationMs).toBe('number')
  })
})
