import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  binanceXauPolicy, createBinanceXauRuntime, createMacroMarketStore,
  BINANCE_XAU_COLLECT_JOB_ID, type BinanceXauTransport
} from '@capabilities/market-watch'

const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

const now = Date.UTC(2026, 11, 22, 5, 45)
const closedBar = (open: number, close: number) => [open, '1', '1', '1', String(close), '0', open + 300_000 - 1, '0', 1, '0', '0', '0']
const jobRuntime = () => {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
  const schedules: unknown[] = []
  const enqueued: unknown[] = []
  return {
    handlers, schedules, enqueued,
    registerHandler: (id: string, handler: (payload: unknown) => Promise<unknown>) => { handlers.set(id, handler) },
    setSchedule: (definition: unknown) => { schedules.push(definition) },
    enqueueDefinition: async (definition: unknown) => { enqueued.push(definition); return { id: 'run-1' } }
  }
}
const openStore = () => {
  const directory = mkdtempSync(join(tmpdir(), 'binance-xau-runtime-')); directories.push(directory)
  return createMacroMarketStore(join(directory, 'macro-market.sqlite'))
}

describe('Binance XAU runtime', () => {
  it('uses the perpetual first and falls back to spot when the perpetual fails', async () => {
    const store = openStore()
    const runtime = jobRuntime()
    const requested: string[] = []
    const transport: BinanceXauTransport = async url => {
      requested.push(new URL(url).origin)
      if (new URL(url).origin.includes('fapi.binance.com')) return { state: 'unavailable', failureCode: 'transport-unavailable' }
      return { state: 'ok', status: 200, body: [closedBar(Date.UTC(2026, 11, 22, 5, 40), 4181)] }
    }
    const xau = createBinanceXauRuntime({
      store, jobRuntime: runtime as never, resolveProfile: async () => ({ enabled: true }),
      transport, now: () => now
    })
    expect(runtime.handlers.has(BINANCE_XAU_COLLECT_JOB_ID)).toBe(true)
    await expect(xau.run()).resolves.toMatchObject({ state: 'stored', market: 'spot' })
    expect(requested).toEqual(['https://fapi.binance.com', 'https://api.binance.com'])
    expect(store.readNote(binanceXauPolicy.notes.lastMarket)).toBe('spot')
    // A second job for the same bucket does not spend another request.
    await expect(xau.run()).resolves.toEqual({ state: 'idle' })
    store.close()
  })

  it('writes nothing and records disabled when the reader switches both feeds off', async () => {
    const store = openStore()
    const runtime = jobRuntime()
    const transport: BinanceXauTransport = async () => { throw new Error('must not fetch') }
    const xau = createBinanceXauRuntime({
      store, jobRuntime: runtime as never, resolveProfile: async () => ({ enabled: false }),
      transport, now: () => now
    })
    await expect(xau.run()).resolves.toEqual({ state: 'disabled' })
    expect(store.count('xau-usd')).toBe(0)
    expect(store.readNote(binanceXauPolicy.notes.lastOutcome)).toBe('disabled')
    store.close()
  })
})
