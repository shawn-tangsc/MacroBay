import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { configureMarketOpenRuntime, marketOpenVerdictStoreConfigured } from './configureMarketOpenRuntime'
import { marketOpenReadPorts } from '../public-query/marketOpenReadPorts'

const readPorts = { get: () => undefined } as never

describe('market-open 统一装配：store + 读口，未配 fail-closed', () => {
  it('装配后 store 落在 dataDir/market-open.sqlite、读口可用；dispose 后回到 unreadable', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-entry-'))
    const now = '2026-12-26T00:00:00.000Z'
    const handle = configureMarketOpenRuntime({ now: () => now, readPorts, dataDir, log: vi.fn() })
    expect(handle).toBeDefined()
    expect(marketOpenVerdictStoreConfigured()).toBe(true)
    expect(existsSync(join(dataDir, 'market-open.sqlite'))).toBe(true)
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: 'zodiac-rooster:open08:2026-12-26' }))
      .toEqual({ state: 'missing' })
    handle!.dispose()
    expect(marketOpenVerdictStoreConfigured()).toBe(false)
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: 'zodiac-rooster:open08:2026-12-26' }))
      .toEqual({ state: 'unreadable', reasonCode: 'store-unconfigured' })
  })

  it('store 打不开：读口 fail-closed，不静默当空库', async () => {
    const log = vi.fn()
    // dataDir 指向一个普通文件 → 建库失败。
    const file = join(mkdtempSync(join(tmpdir(), 'mb-market-open-entry-bad-')), 'not-a-dir')
    writeFileSync(file, 'x', 'utf8')
    configureMarketOpenRuntime({ now: () => '2026-12-26T00:00:00.000Z', readPorts, dataDir: file, log })
    expect(log).toHaveBeenCalledWith('warn', 'MARKET_OPEN_VERDICT_STORE_UNAVAILABLE', expect.anything())
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: 'x' }))
      .toEqual({ state: 'unreadable', reasonCode: 'store-unconfigured' })
    configureMarketOpenRuntime(undefined)
  })
})
