import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  binanceXauPolicy, createBinanceXauCollector, createMacroMarketStore, type BinanceXauTransport
} from '@capabilities/market-watch'

const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

const now = Date.UTC(2026, 11, 22, 5, 45)
const closedBar = (open: number, close: number) => [open, '1', '1', '1', String(close), '0', open + 300_000 - 1, '0', 1, '0', '0', '0']
const openStore = () => {
  const directory = mkdtempSync(join(tmpdir(), 'binance-xau-')); directories.push(directory)
  return createMacroMarketStore(join(directory, 'macro-market.sqlite'))
}

describe('Binance XAU collector', () => {
  it('stores closed five-minute closes under xau-usd and records the market it read', async () => {
    const store = openStore()
    const urls: string[] = []
    const transport: BinanceXauTransport = async url => {
      urls.push(url)
      return { state: 'ok', status: 200, body: [
        closedBar(Date.UTC(2026, 11, 22, 5, 35), 4178.5),
        closedBar(Date.UTC(2026, 11, 22, 5, 40), 4180.5)
      ] }
    }
    const collector = createBinanceXauCollector({ store, transport, now: () => now })
    const result = await collector.run('futures', now)
    expect(result).toMatchObject({ state: 'stored', plan: 'backfill', market: 'futures', series: ['xau-usd'] })
    expect(new URL(urls[0]!).origin).toBe('https://fapi.binance.com')
    expect(new URL(urls[0]!).searchParams.get('symbol')).toBe('XAUUSDT')
    expect(store.latest('xau-usd')).toEqual({ atMs: Date.UTC(2026, 11, 22, 5, 40), value: 4180.5 })
    expect(store.readNote(binanceXauPolicy.notes.lastMarket)).toBe('futures')
    expect(store.readNote(binanceXauPolicy.notes.lastOutcome)).toBe('stored')
    expect(store.readNote(binanceXauPolicy.notes.lastRunAtMs)).toBe(String(now))
    store.close()
  })

  it('uses the spot endpoint when the spot market is the one asked for', async () => {
    const store = openStore()
    const urls: string[] = []
    const transport: BinanceXauTransport = async url => {
      urls.push(url)
      return { state: 'ok', status: 200, body: [closedBar(Date.UTC(2026, 11, 22, 5, 40), 4181)] }
    }
    await createBinanceXauCollector({ store, transport, now: () => now }).run('spot', now)
    expect(new URL(urls[0]!).origin).toBe('https://api.binance.com')
    expect(new URL(urls[0]!).pathname).toBe('/api/v3/klines')
    store.close()
  })
})
