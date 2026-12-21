import { afterEach, describe, expect, it } from 'vitest'

import {
  briefingReadPorts,
  configureBriefingRuntime,
  currentBriefMarketBackfill,
  installBriefMarketBackfill,
  setBriefMarketBackfill
} from '@capabilities/briefing'

afterEach(() => {
  configureBriefingRuntime(undefined)
  setBriefMarketBackfill(undefined)
})

describe('briefingReadPorts', () => {
  it('exposes installBriefBackfill as the same installer market-watch used to receive from product wiring', () => {
    expect(briefingReadPorts.installBriefBackfill).toBe(installBriefMarketBackfill)
    expect(typeof briefingReadPorts.installBriefBackfill).toBe('function')
  })

  it('installBriefBackfill installs the brief bar backfill from the cross-asset store and client', () => {
    setBriefMarketBackfill(undefined)
    expect(currentBriefMarketBackfill()).toBeUndefined()
    const store = { revision: 0, queryAt: () => [], append: () => undefined }
    briefingReadPorts.installBriefBackfill(store as never, {} as never)
    const installed = currentBriefMarketBackfill()
    expect(installed).toBeDefined()
    expect(typeof installed?.hasBar).toBe('function')
    expect(typeof installed?.collect).toBe('function')
    expect(typeof installed?.append).toBe('function')
    // The store's own query is what answers "already stored?" (no fabricated bar).
    expect(installed?.hasBar({ asset: 'btc', atMs: 0, asOfMs: 0 })).toBe(false)
  })
})
