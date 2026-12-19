import { mkdtempSync, rmSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createMacroMarketStore, type MacroMarketStore } from './macroMarketStore'
import { createMacroMarketMetricWindowSink } from './macroMarketMetricWindowSink'
import { createTreasuryTgaHistorySink, treasuryTgaHistoryPoints } from './treasuryTgaHistory'

const directories: string[] = []
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }) })

const openStore = (): MacroMarketStore => {
  const directory = mkdtempSync(join(tmpdir(), 'treasury-tga-history-')); directories.push(directory)
  return createMacroMarketStore(join(directory, 'macro-market.sqlite'))
}

const nowMs = Date.UTC(2026, 11, 13, 12, 0, 0)
const meta = JSON.stringify({ metricKey: 'US_TGA_BALANCE' })

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, '../../../../../capabilities/macro-research/adapters/fixtures', name), 'utf8'))
}

describe('treasuryTgaHistoryPoints', () => {
  it('turns the whole report window into daily USD points, newest day included', () => {
    const points = treasuryTgaHistoryPoints({
      payload: loadFixture('treasury-tga-falling-sample.json'), observedAtMs: nowMs
    })

    expect(points).toHaveLength(4)
    expect(points[0]).toEqual({
      series: 'tga', atMs: Date.parse('2026-12-07T00:00:00.000Z'), value: 885_747_000_000, observedAtMs: nowMs
    })
    expect(points.at(-1)).toEqual({
      series: 'tga', atMs: Date.parse('2026-12-10T00:00:00.000Z'), value: 805_541_000_000, observedAtMs: nowMs
    })
  })

  it('keeps a report day with no closing row absent instead of storing 0', () => {
    const points = treasuryTgaHistoryPoints({
      payload: {
        data: [
          { record_date: '2026-12-09', account_type: 'Treasury General Account (TGA) Closing Balance', open_today_bal: '823025', close_today_bal: 'null' },
          { record_date: '2026-12-10', account_type: 'Treasury General Account (TGA) Opening Balance', open_today_bal: '823025', close_today_bal: 'null' }
        ]
      },
      observedAtMs: nowMs
    })
    expect(points.map((point) => new Date(point.atMs).toISOString().slice(0, 10))).toEqual(['2026-12-09'])
    expect(points[0]?.value).toBe(823_025_000_000)
  })
})

describe('createTreasuryTgaHistorySink', () => {
  it('stores the window once: the key is the series and the report day', () => {
    const store = openStore()
    const sink = createTreasuryTgaHistorySink({ store, now: () => nowMs })
    const payloadBody = JSON.stringify(loadFixture('treasury-tga-falling-sample.json'))

    expect(sink({ sourceId: 'treasury-fiscal-data', payloadBody, payloadMetaJson: meta })).toEqual({ state: 'stored', added: 4 })
    expect(sink({ sourceId: 'treasury-fiscal-data', payloadBody, payloadMetaJson: meta })).toEqual({ state: 'unchanged', added: 0 })
    expect(store.count('tga')).toBe(4)
    expect(store.latest('tga')).toEqual({ atMs: Date.parse('2026-12-10T00:00:00.000Z'), value: 805_541_000_000 })
    store.close()
  })

  it('ignores another source, another metric key, a body it cannot parse, and never throws', () => {
    const store = openStore()
    const sink = createTreasuryTgaHistorySink({ store, now: () => nowMs })
    const payloadBody = JSON.stringify(loadFixture('treasury-tga-rising-sample.json'))

    expect(sink({ sourceId: 'fred-rates-liquidity', payloadBody, payloadMetaJson: meta })).toEqual({ state: 'skipped', added: 0 })
    expect(sink({ sourceId: 'treasury-fiscal-data', payloadBody, payloadMetaJson: JSON.stringify({ metricKey: 'OTHER' }) }))
      .toEqual({ state: 'skipped', added: 0 })
    expect(sink({ sourceId: 'treasury-fiscal-data', payloadMetaJson: meta })).toEqual({ state: 'skipped', added: 0 })
    expect(sink({ sourceId: 'treasury-fiscal-data', payloadBody: '{not json', payloadMetaJson: meta }))
      .toEqual({ state: 'skipped', added: 0 })
    expect(store.count()).toBe(0)
    store.close()
  })
})

describe('createMacroMarketMetricWindowSink', () => {
  it('fans one pipeline window out to both daily sources, each under its own series', () => {
    const store = openStore()
    const sink = createMacroMarketMetricWindowSink({ store, now: () => nowMs })
    sink({
      sourceId: 'treasury-fiscal-data',
      payloadBody: JSON.stringify(loadFixture('treasury-tga-rising-sample.json')),
      payloadMetaJson: meta
    })
    sink({
      sourceId: 'fred-rates-liquidity',
      payloadBody: JSON.stringify({
        observations: [{ date: '2026-12-07', value: '4.10' }, { date: '2026-12-08', value: '4.13' }]
      }),
      payloadMetaJson: JSON.stringify({ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD' })
    })

    expect(store.count('tga')).toBe(3)
    expect(store.count('ust-10y')).toBe(2)
    store.close()
  })
})
