import { afterEach, beforeEach, expect, it } from 'vitest'

import type { ProductIpcHandler } from '@platform/desktop/ipc/productIpcRegistry'

import { provenanceMethods, type ProvenanceExplanation } from '../contracts/provenanceContracts'
import { registerProvenanceIpc } from './registerProvenanceIpc'
import { configureTraceabilityOwners, resetTraceabilityOwnersForTests } from './traceabilityCatalog'

const policyRefs = {
  'flat-band.dxy': () => 0.06,
  'flat-band.gold': () => 0.04,
  'flat-band.index': () => 0.05,
  'flat-band.btc': () => 0.07,
  'band.window-scale-24h': () => Math.sqrt(24),
  'reading.window': () => '24h',
  'correlation.interval': () => '5m',
  'correlation.minimumPairs': () => 36,
  'correlation.expectedPairs': () => 288,
  'retention.hot-ms': () => 8 * 24 * 3_600_000,
  'retention.cold-ms': () => 30 * 24 * 3_600_000,
  'chart.stride-7d': () => 12,
  'macro.carry-ms': () => 1,
  'macro.anchor-lookback-ms': () => 1,
  'bar.interval-ms': () => 300_000
} as const

beforeEach(() => {
  configureTraceabilityOwners({
    policyRefs,
    functionRefs: {
      crossAssetLegDirection: () => undefined,
      resolveCrossAssetReading: () => undefined,
      analyzeCrossAssetHistory: () => undefined,
      crossAssetMacroCurves: () => undefined
    }
  })
})
afterEach(() => resetTraceabilityOwnersForTests())

/** 门本身：合法请求得到从 owner 现读的口径；非法请求与别侧的族各有自己的回答。 */
function handler() {
  const registered = new Map<string, ProductIpcHandler>()
  registerProvenanceIpc((productId, method, run) => { registered.set(`${productId}:${method}`, run) }, 'sample-product')
  return registered.get(`sample-product:${provenanceMethods.explainFigure}`)!
}

it('answers a family it owns through the product boundary', async () => {
  const answer = await handler()({ family: 'cross-market-reading' }) as ProvenanceExplanation
  expect(answer.state).toBe('available')
  expect(answer.state === 'available' && answer.values['flat-band.dxy']).toBe(0.06)
  expect(answer.state === 'available' && answer.cadence).toEqual({ kind: 'bar', intervalMs: 300_000 })
})

it('answers "not on this side" for the renderer\'s family, and refuses a malformed request', async () => {
  const other = await handler()({ family: 'daily-rate-row' }) as ProvenanceExplanation
  expect(other).toMatchObject({ state: 'unavailable', family: 'daily-rate-row', reason: 'not-on-this-side' })
  const malformed = await handler()({ family: 'not a family' }) as ProvenanceExplanation
  expect(malformed.state).toBe('unavailable')
})
