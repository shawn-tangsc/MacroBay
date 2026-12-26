import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { configureMarketOpenRuntime, marketOpenVerdictStoreConfigured } from './configureMarketOpenRuntime'
import { marketOpenReadPorts } from '../public-query/marketOpenReadPorts'
import { marketOpenVerdictWatchJobDefinition } from '../jobs/verdictWatchJobDefinition'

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

  it('延迟 analysisRepository 在装配期不可读时也不把 store 判成不可用', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-entry-deferred-'))
    const log = vi.fn()
    const deferred = new Proxy({}, {
      get() { throw new Error('analysis-repository-unavailable') }
    })
    const handle = configureMarketOpenRuntime({
      now: () => '2026-12-26T00:00:00.000Z',
      readPorts,
      dataDir,
      log,
      analysisRepository: deferred as never
    })
    expect(log).not.toHaveBeenCalledWith('warn', 'MARKET_OPEN_VERDICT_STORE_UNAVAILABLE', expect.anything())
    expect(marketOpenVerdictStoreConfigured()).toBe(true)
    expect(await marketOpenReadPorts.queryMarketOpenRecord({ recordId: 'zodiac-rooster:open08:2026-12-26' }))
      .toEqual({ state: 'missing' })
    handle!.dispose()
  })

  it('监听作业：store 可用时注册 handler 并排期，dispose 后撤销排期；store 不可用时不排', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mb-market-open-watch-'))
    const handlers = new Map<string, unknown>()
    const scheduled: Array<{ id: string; audience: string; trigger: unknown }> = []
    const removed: string[] = []
    const jobRuntime = {
      registerHandler: (id: string, handler: unknown) => { handlers.set(id, handler) },
      setSchedule: (definition: { id: string; audience: string; trigger: unknown }) => { scheduled.push(definition) },
      removeSchedule: (id: string) => { removed.push(id) }
    } as never
    const handle = configureMarketOpenRuntime({ now: () => '2026-12-26T00:00:00.000Z', readPorts, dataDir, jobRuntime })
    const definition = marketOpenVerdictWatchJobDefinition()
    expect(scheduled.map((entry) => entry.id)).toEqual([definition.id])
    expect(scheduled[0]).toMatchObject({ audience: 'internal', trigger: { kind: 'interval', intervalMs: 60_000 } })
    expect(handlers.has(definition.handlerId)).toBe(true)
    handle!.dispose()
    expect(removed).toEqual([definition.id])

    const bad = join(mkdtempSync(join(tmpdir(), 'mb-market-open-watch-bad-')), 'file')
    writeFileSync(bad, 'x', 'utf8')
    configureMarketOpenRuntime({ now: () => '2026-12-26T00:00:00.000Z', readPorts, dataDir: bad, jobRuntime, log: vi.fn() })
    expect(scheduled).toHaveLength(1)
    configureMarketOpenRuntime(undefined)
  })
})
