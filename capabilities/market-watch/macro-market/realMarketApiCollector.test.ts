import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRealMarketApiCollector, type RealMarketApiTransport } from '@capabilities/market-watch'
import { realMarketApiBackfillNote, realMarketApiDeepBackfillNote, realMarketApiPolicy } from '@capabilities/market-watch'
import { realMarketApiCandleResponse, realMarketApiPriceResponse } from '@capabilities/market-watch/browser'
import { createMacroMarketStore, type MacroMarketStore } from '@capabilities/market-watch'
import { macroMarketBackfillBars, macroMarketReturn } from '@capabilities/market-watch'

const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

/** A key of the shape the provider issues. It is never the user's key, and it is never written down. */
export const TEST_KEY = `${'ab12'.repeat(16)}`
const series = realMarketApiPolicy.series.dollarIndex
const at = (minute: number) => Date.UTC(2026, 9, 14, 11, minute)
/**
 * A store whose one-time deep backfill has already run, so what a test observes is the ordinary path.
 *
 * The ladder is deliberately once-only, and the tests that were written before it describe the cadence
 * after the repair — this is how they say "the history was already deepened, carry on".
 */
const withDeepBackfillDone = (store: MacroMarketStore, ranAtMs = 0): MacroMarketStore => {
  store.note(realMarketApiDeepBackfillNote(series, 'ranAtMs'), String(ranAtMs))
  return store
}

const openStore = (): MacroMarketStore => {
  const directory = mkdtempSync(join(tmpdir(), 'real-dxy-')); directories.push(directory)
  return createMacroMarketStore(join(directory, 'macro-market.sqlite'))
}

type Route = Readonly<{ status?: number; body?: unknown; failure?: 'transport-unavailable' }>
/** The symbol a URL asked for, so the transport can answer that instrument and nothing else. */
const requestedSymbol = (url: string): string => new URL(url).searchParams.get('symbolCode') ?? ''
/** The provider's own answer for the real dollar index. */
const instrumentBody = (url: string): unknown =>
  url.includes('/api/v1/candle') ? realMarketApiCandleResponse : realMarketApiPriceResponse
/** A transport that answers by endpoint and remembers every URL it was handed. */
function transportFor(routes: Readonly<{ price?: Route; candle?: Route }> = {}) {
  const urls: string[] = []
  const transport: RealMarketApiTransport = async url => {
    urls.push(url)
    const route = url.includes('/api/v1/candle') ? routes.candle : routes.price
    if (route?.failure) return { state: 'unavailable', failureCode: route.failure }
    return { state: 'ok', status: route?.status ?? 200, body: route?.body ?? instrumentBody(url) }
  }
  return { transport, urls }
}

const collectorFor = (store: MacroMarketStore, transport: RealMarketApiTransport, apiKey: string = TEST_KEY) =>
  createRealMarketApiCollector({ store, transport, credentials: async () => apiKey })
/** The unkeyed case is its own collector rather than a default argument: `undefined` is not "absent". */
const keylessCollectorFor = (store: MacroMarketStore, transport: RealMarketApiTransport) =>
  createRealMarketApiCollector({ store, transport, credentials: async () => undefined })

describe('the real dollar index collector', () => {
  it('backfills five-minute history for the dollar index on its first tick, then reads one bar', async () => {
    const store = withDeepBackfillDone(openStore())
    const { transport, urls } = transportFor()
    const collector = collectorFor(store, transport)

    // No history and no force flag: the first tick of a fresh profile has no phase to be late for.
    await expect(collector.run(at(0))).resolves.toEqual({
      state: 'stored', plan: 'backfill', added: 3, credits: 2, series: [series]
    })
    // One price leg and one history leg, both on the five-minute bar that is recorded.
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain('/api/v1/price?')
    expect(urls[0]).toContain('symbolCode=DXY')
    expect(urls[0]).toContain('timeFrame=M5')
    expect(urls[1]).toContain('/api/v1/candle?')
    expect(urls[1]).toContain('symbolCode=DXY')
    expect(urls[1]).toContain('timeFrame=M5')
    // A week of five-minute bars, which is what the longest window on the wire needs.
    expect(urls[1]).toContain(`limit=${macroMarketBackfillBars(5 * 60_000)}`)
    // The price leg's own bar is stored first, so the fresher close survives the backfill's duplicate.
    expect(store.latest(series)).toEqual({ atMs: Date.UTC(2026, 9, 14, 11, 30), value: 102.236 })
    expect(store.count(series)).toBe(3)
    expect(store.readNote(realMarketApiPolicy.notes.lastPlan)).toBe('backfill')
    expect(store.readNote(realMarketApiPolicy.notes.lastRunAtMs)).toBe(String(at(0)))
    expect(store.readNote(realMarketApiBackfillNote(series))).toBe(String(at(0)))
    store.close()
  })

/** A page for one rung of the deep backfill: `count` bars, `stepMs` apart, ending at the newest one. */
function ladderPage(symbolCode: string, newestAtMs: number, stepMs: number, count: number) {
  return {
    data: Array.from({ length: count }, (_, index) => ({
      symbolCode, openPrice: 100, closePrice: 100 + index, highPrice: 101, lowPrice: 99, volume: 1,
      openTime: new Date(newestAtMs - index * stepMs).toISOString()
    }))
  }
}

/**
 * The provider as it would have to behave for a week to arrive in one tick: a page holds as many bars
 * as this product asks for, so the deeper time frames reach further back.
 */
function deepTransportFor(options: Readonly<{ refuse?: string; pageBars?: number }> = {}) {
  const urls: string[] = []
  const newestAtMs = Date.UTC(2026, 9, 14, 11, 30)
  const transport: RealMarketApiTransport = async url => {
    urls.push(url)
    const parsed = new URL(url)
    const symbol = parsed.searchParams.get('symbolCode') ?? 'DXY'
    const timeFrame = parsed.searchParams.get('timeFrame') ?? 'M5'
    if (parsed.pathname.endsWith('/price')) {
      return { state: 'ok', status: 200, body: realMarketApiPriceResponse }
    }
    if (options.refuse === timeFrame) return { state: 'ok', status: 403, body: { message: 'plan does not include this time frame' } }
    const stepMs = { M5: 5 * 60_000, M15: 15 * 60_000, H1: 3_600_000, H4: 4 * 3_600_000 }[timeFrame]!
    const rows = options.pageBars ?? Number(parsed.searchParams.get('limit'))
    return { state: 'ok', status: 200, body: ladderPage(symbol, newestAtMs, stepMs, rows) }
  }
  return { transport, urls }
}

describe('the licensed source\'s one-time deep backfill', () => {
  it('asks a ladder of time frames once, deep enough that the seven-day window can be answered', async () => {
    const store = openStore()
    const { transport, urls } = deepTransportFor()
    await collectorFor(store, transport).run(at(0))

    // A page is capped at about a day of bars, so the deeper rungs are what reach a week back.
    const candleTimeFrames = urls.filter(url => url.includes('/api/v1/candle')).map(url => new URL(url).searchParams.get('timeFrame'))
    expect(candleTimeFrames).toEqual(['M5', 'M15', 'H1', 'H4'])
    expect(urls.filter(url => url.includes('timeFrame=H1'))[0]).toContain(`limit=${macroMarketBackfillBars(3_600_000)}`)
    expect(urls.filter(url => url.includes('timeFrame=H4'))[0]).toContain(`limit=${macroMarketBackfillBars(14_400_000)}`)

    // The point of the whole exercise: the longest window now computes instead of reading as blank.
    expect(macroMarketReturn(store, series, '7d')).toMatchObject({ state: 'available' })
    // What each rung actually returned is left in the store, so the provider's own ceiling is readable.
    const evidence = store.readNote(realMarketApiDeepBackfillNote(series, 'evidence')) ?? ''
    for (const timeFrame of ['M5', 'M15', 'H1', 'H4']) expect(evidence).toContain(`${timeFrame}:`)
    expect(store.readNote(realMarketApiDeepBackfillNote(series, 'ranAtMs'))).toBe(String(at(0)))
    store.close()
  })

  it('repairs the history even when the ordinary backfill is not due yet', async () => {
    const store = openStore()
    // What a running app looks like on the tick after a restart: an older build armed the six-hour gate
    // minutes ago, and the series is still short. The repair must not queue behind that gate — waiting
    // for it is exactly how the week stayed missing while every tick reported `stored`.
    store.note(realMarketApiBackfillNote(series), String(at(0) - 22 * 60_000))
    const { transport, urls } = deepTransportFor()
    await collectorFor(store, transport).run(at(0))

    expect(urls.filter(url => url.includes('timeFrame=H4'))).toHaveLength(1)
    expect(macroMarketReturn(store, series, '7d')).toMatchObject({ state: 'available' })
    expect(store.readNote(realMarketApiDeepBackfillNote(series, 'ranAtMs'))).toBe(String(at(0)))
    store.close()
  })

  it('never asks the ladder twice, even though the history is still short', async () => {
    const store = openStore()
    // Eight bars per rung leaves the series well short of a week, which is the case that tempts a retry.
    const { transport, urls } = deepTransportFor({ pageBars: 8 })
    const collector = collectorFor(store, transport)
    await collector.run(at(0))
    const afterFirst = urls.length
    // Six hours later the ordinary thin-history retry is due, and the series is still short of a week.
    await collector.run(at(0) + realMarketApiPolicy.backfillRetryMs)

    const later = urls.slice(afterFirst).filter(url => url.includes('/api/v1/candle'))
    // One rung — the ordinary backfill — not the ladder all over again.
    expect(later.map(url => new URL(url).searchParams.get('timeFrame'))).toEqual(['M5'])
    expect(store.readNote(realMarketApiDeepBackfillNote(series, 'ranAtMs'))).toBe(String(at(0)))
    store.close()
  })

  it('keeps the level and the rungs that answered when one rung is refused', async () => {
    const store = openStore()
    const { transport } = deepTransportFor({ refuse: 'H4' })
    await expect(collectorFor(store, transport).run(at(0))).resolves.toMatchObject({ state: 'stored', credits: 5 })

    // A refused rung is not the instrument failing: the level and the nearer rungs are still stored.
    expect(store.latest(series)).toBeDefined()
    const evidence = store.readNote(realMarketApiDeepBackfillNote(series, 'evidence')) ?? ''
    expect(evidence).toContain('H4:0')
    expect(evidence).toContain('H1:')
    store.close()
  })

  it('counts a ladder that came back empty as run, so it cannot repeat forever', async () => {
    const store = openStore()
    const urls: string[] = []
    const transport: RealMarketApiTransport = async url => {
      urls.push(url)
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/price')) {
        return { state: 'ok', status: 200, body: realMarketApiPriceResponse }
      }
      return { state: 'ok', status: 200, body: { data: [] } }
    }
    const collector = collectorFor(store, transport)
    await expect(collector.run(at(0))).resolves.toMatchObject({ state: 'stored' })
    expect(store.readNote(realMarketApiDeepBackfillNote(realMarketApiPolicy.series.dollarIndex, 'ranAtMs'))).toBe(String(at(0)))
    expect(store.readNote(realMarketApiDeepBackfillNote(realMarketApiPolicy.series.dollarIndex, 'evidence'))).toContain('M5:0')

    const afterFirst = urls.length
    await collector.run(at(0) + realMarketApiPolicy.backfillRetryMs)
    expect(urls.slice(afterFirst).filter(url => url.includes('/api/v1/candle')).map(url => new URL(url).searchParams.get('timeFrame')))
      .toEqual(['M5'])
    store.close()
  })
})

  it('keeps the instrument refusal on an all-failed tick so a permanent refusal can still notify', async () => {
    const store = openStore()
    const transport: RealMarketApiTransport = async () => ({ state: 'ok', status: 403, body: { status: 'error', code: 403 } })
    const result = await collectorFor(store, transport).run(at(0))

    expect(result).toMatchObject({
      state: 'unavailable', failureCode: 'plan-restricted',
      failures: [{ symbolCode: 'DXY', failureCode: 'plan-restricted' }]
    })
    expect(store.count(series)).toBe(0)
    expect(store.readNote(realMarketApiPolicy.notes.lastSymbolFailures)).toBe('DXY:plan-restricted')
    store.close()
  })

  it('clears the symbol-level failure note on the tick where the instrument answered again', async () => {
    const store = withDeepBackfillDone(openStore())
    const refusing: RealMarketApiTransport = async () => ({ state: 'ok', status: 400, body: {
      statusCode: 400, message: 'One or more validation errors occurred.',
      errors: [{ propertyName: '', errorCode: 'ERR_0008_SYMBOL_NOT_SUPPORTED', errorMessage: 'Symbol is not supported' }]
    } })
    await collectorFor(store, refusing).run(at(0))
    expect(store.readNote(realMarketApiPolicy.notes.lastSymbolFailures)).toBe('DXY:symbol-not-supported')

    const { transport } = transportFor()
    const result = await collectorFor(store, transport).run(at(0) + realMarketApiPolicy.intervalMs)
    expect(result).not.toHaveProperty('failures')
    expect(store.readNote(realMarketApiPolicy.notes.lastSymbolFailures)).toBe('')
    store.close()
  })

  it('collects on its own five-minute cadence and no sooner, measured from the last successful tick', async () => {
    const store = withDeepBackfillDone(openStore())
    const { transport, urls } = transportFor()
    const collector = collectorFor(store, transport)

    await expect(collector.run(at(0), { force: true })).resolves.toMatchObject({ state: 'stored' })
    await expect(collector.run(at(1))).resolves.toEqual({ state: 'idle', credits: 0 })
    // The interval trigger fires a moment after the boundary that armed it, so a tick that arrives a
    // little before the full five minutes has to be treated as due — otherwise the cadence doubles.
    await expect(collector.run(at(4))).resolves.toMatchObject({ state: 'unchanged', plan: 'latest' })
    // One price leg per due tick, and the history leg only while its retry window is open: the first
    // tick backfilled it, the third read the price and asked for no history.
    expect(urls).toHaveLength(3)
    // The second tick lands inside the bar the first one already stored, so nothing is written twice.
    expect(store.count(series)).toBe(3)
    store.close()
  })

  it('reports the provider\'s own failures and writes nothing at all', async () => {
    const cases = [
      // One price request is what a refused tick costs.
      [{ price: { status: 401 } }, 'credential-rejected', 1],
      [{ price: { status: 403 } }, 'plan-restricted', 1],
      [{ price: { status: 429 } }, 'rate-limited', 1],
      [{ price: { failure: 'transport-unavailable' as const } }, 'transport-unavailable', 1],
      [{ price: { status: 200, body: { ...realMarketApiPriceResponse, closePrice: '102.237' } } }, 'response-invalid', 1],
      // The backfill is part of its instrument's tick: a page this product cannot read fails that
      // instrument rather than leaving a level stored beside a history nobody could read — one price
      // and one candle leg spent.
      [{ candle: { body: { data: [] } } }, 'response-invalid', 2]
    ] as const
    for (const [routes, failureCode, credits] of cases) {
      // The ordinary backfill keeps its own rule: an unreadable history page fails that instrument.
      const store = withDeepBackfillDone(openStore())
      const { transport } = transportFor(routes)
      await expect(collectorFor(store, transport).run(at(0))).resolves.toEqual({
        state: 'unavailable', failureCode, credits,
        failures: [{ symbolCode: 'DXY', failureCode }]
      })
      expect(store.count(series)).toBe(0)
      expect(store.readNote(realMarketApiPolicy.notes.lastFailureCode)).toBe(failureCode)
      expect(store.readNote(realMarketApiPolicy.notes.lastRunAtMs)).toBeUndefined()
      store.close()
    }
  })

  it('asks for no key it does not have, and spends no request on one', async () => {
    const store = openStore()
    const { transport, urls } = transportFor()
    await expect(keylessCollectorFor(store, transport).run(at(0))).resolves.toEqual({
      state: 'unavailable', failureCode: 'credential-missing', credits: 0
    })
    expect(urls).toHaveLength(0)
    store.close()
  })

  it('retries a thin backfill only after six hours, so every tick is not two requests', async () => {
    const store = withDeepBackfillDone(openStore())
    const { transport, urls } = transportFor()
    const collector = collectorFor(store, transport)
    // The fixture's three bars leave the series too short for the 24h window, which is exactly the
    // provider-stingy case the guard exists for.
    await collector.run(at(0))
    await collector.run(at(5))
    // One history leg, only on the tick whose retry window is open for it.
    expect(urls.filter(url => url.includes('/api/v1/candle'))).toHaveLength(1)
    // Six hours later the history is worth asking for again.
    await collector.run(at(0) + realMarketApiPolicy.backfillRetryMs)
    expect(urls.filter(url => url.includes('/api/v1/candle'))).toHaveLength(2)
    store.close()
  })

  it('never writes the key anywhere it could be read back', async () => {
    const store = openStore()
    const { transport } = transportFor({ price: { status: 401 } })
    const captured: string[] = []
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map(level => vi.spyOn(console, level)
      .mockImplementation((...args: unknown[]) => { captured.push(args.map(String).join(' ')) }))
    try {
      await collectorFor(store, transport).run(at(0))
      await collectorFor(store, transport).run(at(0), { force: true })
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    const keyFragment = TEST_KEY.slice(0, 12)
    expect(captured.join('\n')).not.toContain(keyFragment)
    // Nor in anything the store keeps: notes are codes and counters, never a URL.
    const stored = [realMarketApiPolicy.notes.lastPlan, realMarketApiPolicy.notes.lastRunAtMs, realMarketApiPolicy.notes.lastFailureCode]
      .map(note => store.readNote(note) ?? '').join(' ')
    expect(stored).not.toContain(keyFragment)
    expect(store.count()).toBe(0)
    store.close()
  })
})
