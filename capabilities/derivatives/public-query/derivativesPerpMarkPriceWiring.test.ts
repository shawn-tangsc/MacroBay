import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createCapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

import { PERP_MARK_PRICE_BASES } from '../contracts/perpMarkPrice'
import { configureDerivativesReadPorts, derivativesReadPorts } from './derivativesReadPorts'
import { createDerivativesOwnedReadPorts } from './derivativesOwnedReadPorts'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mi-derivatives-mark-price-'))
  dirs.push(dir)
  return dir
}

const jsonResponse = (body: unknown) => ({
  ok: true,
  status: 200,
  redirected: false,
  headers: { get: (name: string) => name.toLowerCase() === 'content-type' ? 'application/json' : null },
  text: async () => JSON.stringify(body)
}) as unknown as Response

afterEach(() => {
  configureDerivativesReadPorts(undefined)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('生产装配：永续标记价读口经 platformFetch 走 premiumIndex / markPriceKlines', () => {
  it('启用源时现价读 premiumIndex.markPrice、时点价读 5m 标记价 K 线', async () => {
    const nowMs = Date.now()
    const at = new Date(nowMs).toISOString()
    const bucket = Math.floor(nowMs / 300_000) * 300_000
    const openMs = bucket - 300_000
    const closeMs = openMs + 300_000
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/fapi/v1/premiumIndex')) {
        return jsonResponse({ symbol: 'BTCUSDT', markPrice: '47000.5', time: nowMs, lastFundingRate: '0.0001' })
      }
      if (url.includes('/fapi/v1/markPriceKlines')) {
        return jsonResponse([[openMs, '0', '0', '0', '47000', '0', closeMs]])
      }
      return jsonResponse({})
    })
    const readPorts = createCapabilityReadPortLookup([{
      capabilityId: 'data-sources',
      readPorts: {
        crossAssetProfiles: {
          resolveProfile: async () => ({ sourceId: 'binance-futures-positioning', enabled: true })
        },
        sourceCredentials: { getByRef: async () => null }
      }
    }])
    const owned = createDerivativesOwnedReadPorts({
      dataDir: tempDir(),
      platformFetch: fetchMock as unknown as typeof fetch,
      readPorts
    })
    configureDerivativesReadPorts(owned)

    await expect(derivativesReadPorts.readPerpMarkPrice({ priceBasis: PERP_MARK_PRICE_BASES.btc })).resolves.toMatchObject({
      ok: true, price: 47000.5, resolution: 'mark', observedAt: new Date(nowMs).toISOString(),
      sourceId: 'binance-futures-positioning', symbol: 'BTCUSDT'
    })
    await expect(derivativesReadPorts.readPerpMarkPriceAt({
      priceBasis: PERP_MARK_PRICE_BASES.btc, at
    })).resolves.toMatchObject({
      ok: true, price: 47000, resolution: '5m', observedAt: new Date(closeMs).toISOString()
    })
    const urls = fetchMock.mock.calls.map(([url]) => String(url))
    expect(urls.some((url) => url.includes('/fapi/v1/premiumIndex'))).toBe(true)
    expect(urls.some((url) => url.includes('/fapi/v1/markPriceKlines'))).toBe(true)
    expect(urls.some((url) => url.includes('/fapi/v1/klines'))).toBe(false)
  })

  it('源关闭 → source-disabled；data-sources 未接线 → not-wired，都不外呼价格端点', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({}))
    const disabled = createDerivativesOwnedReadPorts({
      dataDir: tempDir(),
      platformFetch: fetchMock as unknown as typeof fetch,
      readPorts: createCapabilityReadPortLookup([{
        capabilityId: 'data-sources',
        readPorts: {
          crossAssetProfiles: {
            resolveProfile: async () => ({ sourceId: 'binance-futures-positioning', enabled: false })
          },
          sourceCredentials: { getByRef: async () => null }
        }
      }])
    })
    await expect(disabled.perpMarkPriceReader!.readPerpMarkPrice({ priceBasis: PERP_MARK_PRICE_BASES.btc }))
      .resolves.toEqual({ ok: false, reason: 'source-disabled' })

    const unwired = createDerivativesOwnedReadPorts({
      dataDir: tempDir(),
      platformFetch: fetchMock as unknown as typeof fetch,
      readPorts: createCapabilityReadPortLookup([])
    })
    await expect(unwired.perpMarkPriceReader!.readPerpMarkPrice({ priceBasis: PERP_MARK_PRICE_BASES.btc }))
      .resolves.toEqual({ ok: false, reason: 'not-wired' })
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/fapi/v1/premiumIndex'))).toBe(false)
  })
})
