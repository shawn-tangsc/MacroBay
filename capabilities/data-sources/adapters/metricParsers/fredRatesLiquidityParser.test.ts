import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { parseFredRatesLiquidityPayload } from './fredRatesLiquidityParser'

const FRED_MACRO_SERIES = [
  { key: 'US_2Y_YIELD', providerSeriesId: 'DGS2', metricName: 'US 2Y Treasury Yield', metricKind: 'treasury-yield', comparisonBasis: 'period-change', frequency: 'daily', unit: 'percent' },
  { key: 'US_10Y_YIELD', providerSeriesId: 'DGS10', metricName: 'US 10Y Treasury Yield', metricKind: 'treasury-yield', comparisonBasis: 'period-change', frequency: 'daily', unit: 'percent' },
  { key: 'US_10Y_BREAKEVEN_INFLATION', providerSeriesId: 'T10YIE', metricName: 'US 10Y Breakeven Inflation', metricKind: 'inflation', comparisonBasis: 'period-change', frequency: 'daily', unit: 'percent' },
  { key: 'FED_BALANCE_SHEET', providerSeriesId: 'WALCL', metricName: 'Fed Balance Sheet Total Assets', metricKind: 'liquidity', comparisonBasis: 'period-change', frequency: 'weekly', unit: 'millions-usd' },
  { key: 'HY_CREDIT_SPREAD', providerSeriesId: 'BAMLH0A0HYM2', metricName: 'US High Yield Option-Adjusted Spread', metricKind: 'credit-spread', comparisonBasis: 'period-change', frequency: 'daily', unit: 'percent' },
  { key: 'IG_CREDIT_SPREAD', providerSeriesId: 'BAMLC0A0CM', metricName: 'US Corporate Investment Grade Option-Adjusted Spread', metricKind: 'credit-spread', comparisonBasis: 'period-change', frequency: 'daily', unit: 'percent' },
  { key: 'VIX_CLOSE', providerSeriesId: 'VIXCLS', metricName: 'CBOE Volatility Index Close', metricKind: 'volatility', comparisonBasis: 'period-change', frequency: 'daily', unit: 'index' },
  { key: 'USD_JPY', providerSeriesId: 'DEXJPUS', metricName: 'Japanese Yen to USD Spot Rate', metricKind: 'dollar', comparisonBasis: 'period-change', frequency: 'daily', unit: 'jpy-per-usd' },
  { key: 'REVERSE_REPO_BALANCE', providerSeriesId: 'RRPONTSYD', metricName: 'Overnight Reverse Repurchase Agreements', metricKind: 'liquidity', comparisonBasis: 'period-change', frequency: 'daily', unit: 'billions-usd' }
] as const

const config = {
  sourceId: 'fred-rates-liquidity',
  sourceName: 'FRED Rates & Liquidity',
  sourceGroup: 'macro-regulation',
  adapterType: 'rest-api-poller',
  executionMode: 'polling',
  enabled: true,
  category: 'macro',
  trustLevel: 'high',
  language: 'en',
  collectionPreset: 'balanced',
  desiredRuntimeState: 'polling',
  parserStrategy: 'fred-rates-liquidity-v1',
  noisePolicy: 'balanced',
  scopePolicy: 'all',
  rawArchiveEnabled: true,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: true,
  adapterConfig: { series: FRED_MACRO_SERIES }
} as const

describe('parseFredRatesLiquidityPayload', () => {
  it('parses rising yield observations with up surprise direction', () => {
    const drafts = parseFredRatesLiquidityPayload(loadFixture('fred-yields-rising-sample.json'), config, 'DGS10')
    expect(drafts[0]?.metricKey).toBe('US_10Y_YIELD')
    expect(drafts[0]?.actual).toBe(4.52)
    expect(drafts[0]?.surpriseDirection).toBe('up')
    expect(drafts[0]?.releaseTime).toBe('2026-07-03T00:00:00.000Z')
  })

  it('parses falling yield observations with down surprise direction', () => {
    const drafts = parseFredRatesLiquidityPayload(loadFixture('fred-yields-falling-sample.json'), config, 'DGS10')
    expect(drafts[0]?.surpriseDirection).toBe('down')
  })

  it('ignores missing-value markers safely', () => {
    expect(() =>
      parseFredRatesLiquidityPayload(
        { observations: [{ date: '2026-07-03', value: '.' }] },
        config,
        'DGS10'
      )
    ).toThrow(/no usable observations/)
  })

  // The three traps the sample body carries: `value` is a string
  // that may be the FRED sentinel `.`, it may arrive without a leading zero, and it exists only for
  // days the market was open — so the observation date is the only honest timestamp.
  it('reads a DGS10 sample body, keeping the observation date and the prior trading day', () => {
    const drafts = parseFredRatesLiquidityPayload(loadFixture('fred-dgs10-real-observations-sample.json'), config, 'DGS10')

    expect(drafts[0]).toMatchObject({
      metricKey: 'US_10Y_YIELD',
      actual: 4.25,
      previous: 4.23,
      unit: 'percent',
      period: '2026-10-09'
    })
    expect(drafts[0]?.releaseTime).toBe('2026-10-09T00:00:00.000Z')
    expect(drafts[0]?.surpriseDirection).toBe('up')
    expect(drafts[0]?.surpriseMagnitude).toBeCloseTo(0.02, 10)
  })

  it('skips the `.` sentinel instead of parsing it, and keeps the last observation', () => {
    const drafts = parseFredRatesLiquidityPayload(loadFixture('fred-t10yie-real-observations-sample.json'), config, 'T10YIE')

    expect(drafts[0]?.metricKey).toBe('US_10Y_BREAKEVEN_INFLATION')
    expect(drafts[0]?.actual).toBe(2.10)
    expect(drafts[0]?.period).toBe('2026-10-13')
    // The sentinel day is not a previous value: 10-12 was a holiday, not a 0.
    expect(drafts[0]?.previous).toBeUndefined()
  })

  it('reads a value without a leading zero as a number', () => {
    const drafts = parseFredRatesLiquidityPayload(
      { observations: [{ date: '2026-10-09', value: '4.8' }] },
      config,
      'DGS2'
    )

    expect(drafts[0]?.actual).toBe(4.8)
    expect(drafts[0]?.metricKey).toBe('US_2Y_YIELD')
    expect(drafts[0]?.period).toBe('2026-10-09')
  })

  it.each([
    ['a padded sentinel', ' . '],
    ['an empty value', ''],
    ['a non-numeric value', 'not-a-number']
  ])('ignores %s and a row with no observation date', (_name, value) => {
    const drafts = parseFredRatesLiquidityPayload(
      {
        observations: [
          { date: '2026-10-09', value: '5.24' },
          { date: '2026-10-08', value },
          { value: '5.00' }
        ]
      },
      config,
      'DGS10'
    )

    expect(drafts[0]?.actual).toBe(5.24)
    expect(drafts[0]?.period).toBe('2026-10-09')
    expect(drafts[0]?.previous).toBeUndefined()
  })

  it('reads a padded number as the number it is', () => {
    const drafts = parseFredRatesLiquidityPayload(
      { observations: [{ date: '2026-10-09', value: '5.24' }, { date: '2026-10-08', value: ' 5.20 ' }] },
      config,
      'DGS10'
    )

    expect(drafts[0]?.previous).toBe(5.2)
  })

  it('parses balance-sheet expansion observations', () => {
    const drafts = parseFredRatesLiquidityPayload(
      loadFixture('fred-balance-sheet-expansion-sample.json'),
      config,
      'WALCL'
    )
    expect(drafts[0]?.metricKey).toBe('FED_BALANCE_SHEET')
    expect(drafts[0]?.metricKind).toBe('liquidity')
    expect(drafts[0]?.surpriseDirection).toBe('up')
  })
})

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(path.join(__dirname, '../fixtures', name), 'utf8'))
}

/**
 * 四条领先读数（用户 2026-12-12 批准）：解析只认登记表，单位与 metricKind 从那里来，
 * 缺值 `.` 那天不产生读数——不是 0。
 */
describe('领先读数：信用利差 / 波动率 / 日元 / 逆回购', () => {
  const payload = (rows: ReadonlyArray<readonly [string, string]>) => ({
    observations: rows.map(([date, value]) => ({ date, value })),
    realtime_end: '2026-12-12'
  })

  it('高收益信用利差：键、种类、单位都从登记表来', () => {
    const drafts = parseFredRatesLiquidityPayload(
      payload([['2026-12-10', '3.12'], ['2026-12-11', '3.25']]), config, 'BAMLH0A0HYM2')
    expect(drafts[0]).toMatchObject({
      metricKey: 'HY_CREDIT_SPREAD', metricKind: 'credit-spread', unit: 'percent',
      actual: 3.25, previous: 3.12, period: '2026-12-11'
    })
  })

  it('投资级利差与 VIX 各用自己的种类，不塞进 rate', () => {
    const ig = parseFredRatesLiquidityPayload(payload([['2026-12-11', '0.98']]), config, 'BAMLC0A0CM')
    const vix = parseFredRatesLiquidityPayload(payload([['2026-12-11', '15.4']]), config, 'VIXCLS')
    expect(ig[0]).toMatchObject({ metricKey: 'IG_CREDIT_SPREAD', metricKind: 'credit-spread', unit: 'percent' })
    expect(vix[0]).toMatchObject({ metricKey: 'VIX_CLOSE', metricKind: 'volatility', unit: 'index' })
  })

  it('日元与逆回购：单位各自写清，逆回购不是 TGA 的重复', () => {
    const jpy = parseFredRatesLiquidityPayload(payload([['2026-12-11', '142.35']]), config, 'DEXJPUS')
    const rrp = parseFredRatesLiquidityPayload(payload([['2026-12-11', '412.6']]), config, 'RRPONTSYD')
    expect(jpy[0]).toMatchObject({ metricKey: 'USD_JPY', metricKind: 'dollar', unit: 'jpy-per-usd' })
    expect(rrp[0]).toMatchObject({ metricKey: 'REVERSE_REPO_BALANCE', metricKind: 'liquidity', unit: 'billions-usd' })
  })

  it('缺值那天（`.`）不出读数，也不补 0', () => {
    const drafts = parseFredRatesLiquidityPayload(
      payload([['2026-12-09', '3.10'], ['2026-12-10', '.'], ['2026-12-11', '3.25']]), config, 'BAMLH0A0HYM2')
    expect(drafts[0]?.period).toBe('2026-12-11')
    expect(drafts[0]?.previous).toBe(3.1)
    expect(drafts[0]?.actual).not.toBe(0)
  })
})
