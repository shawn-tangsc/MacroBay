import '../application/dataSourcePortBindings'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import '../application/sourceRegistryConfiguration.ts'
import {createDefaultSourceProfile as createDefaultSourceProfileBase, resolveAndValidateRuntimeConfig as resolveAndValidateRuntimeConfigBase } from '@capabilities/data-sources'
import { productSourceItemReader } from '../application/sourceRegistryPorts'
import {metricRestApiAdapter } from '@capabilities/data-sources'

const MACRO_SOURCE_IDS = [
  'bls-economic-series',
  'bea-economic-series',
  'fred-rates-liquidity',
  'treasury-fiscal-data'
] as const

describe('metricRestApiAdapter macro parsers', () => {
  for (const sourceId of MACRO_SOURCE_IDS) {
    it(`parses ${sourceId} fixture into metric events`, () => {
      const definition = getIntelligenceSourceDefinition(sourceId)!
      const { config } = resolveAndValidateRuntimeConfig({
        definition,
        profile: createDefaultSourceProfile(definition)
      })
      const fixtureName = macroFixtureForSource(sourceId)
      // The parser takes the record the pipeline stores, not just the body: every required field is
      // stated so a new one cannot slip in unset.
      const rawRecord = {
        rawRecordId: `raw-${sourceId}`,
        sourceId,
        runId: `run-${sourceId}`,
        detectedAt: '2026-07-08T10:00:00.000Z',
        payloadFormat: 'json' as const,
        payloadRefType: 'inline' as const,
        payloadBody: loadFixture(fixtureName),
        payloadHash: `hash-${sourceId}`,
        sourceDedupeKey: `fixture-${sourceId}`,
        parserVersion: 'metric-rest-api-v1',
        payloadMetaJson: macroPayloadMetaForSource(sourceId, fixtureName)
      }

      const parsed = metricRestApiAdapter.parseRawRecord({ config, rawRecord })
      expect(parsed.metricEvents?.length).toBeGreaterThan(0)
      expect(parsed.metricEvents?.[0]?.metricKey).toBeTruthy()
      expect(parsed.metricEvents?.[0]?.actual).toBeTypeOf('number')
    })
  }
})

describe('metricRestApiAdapter.collect', () => {
  it('does not retain DeFiLlama stablecoins as a generic raw-record source', () => {
    expect(metricRestApiAdapter.supportedSourceIds).not.toContain('defillama-stablecoins')
  })

  it('creates one raw record per symbol response', async () => {
    const fetchText = vi.fn(async (url: string) => {
      if (url.includes('ETHUSDT')) return loadFixture('binance-eth-ticker-sample.json')
      if (url.includes('BTCUSDT')) return loadFixture('binance-btc-ticker-negative.json')
      throw new Error(`unexpected url ${url}`)
    })

    const records = await metricRestApiAdapter.collect({
      config: {
        sourceId: 'binance-spot-market',
        sourceName: 'Binance Spot Market',
        sourceGroup: 'exchange-announcement',
        adapterType: 'rest-api-poller',
        executionMode: 'polling',
        enabled: true,
        category: 'exchange-announcement',
        trustLevel: 'high',
        language: 'en',
        collectionPreset: 'balanced',
        desiredRuntimeState: 'polling',
        parserStrategy: 'binance-spot-market-v1',
        noisePolicy: 'balanced',
        scopePolicy: 'watchlist-priority',
        rawArchiveEnabled: false,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: false,
        adapterConfig: {
          endpointUrl: 'https://api.binance.com/api/v3/ticker/24hr',
          symbolParam: 'symbol',
          symbols: ['ETHUSDT', 'BTCUSDT']
        }
      },
      runId: 'run-1',
      fetchText
    })

    expect(records).toHaveLength(2)
    expect(records[0]?.sourceDedupeKey).toContain('ETHUSDT')
    expect(records[1]?.sourceDedupeKey).toContain('BTCUSDT')
    expect(records[0]?.sourceDedupeKey).not.toEqual(records[1]?.sourceDedupeKey)
  })

  /**
   * 国债曲线是 19 条序列、19 个请求。一条挂了只该让那一条缺：把整轮判成失败，会顺带把另外十八条
   * 已经拿到的数据一起丢掉，而它们下一轮才会再来。
   */
  it('keeps the records that answered when one target of the batch fails', async () => {
    const definition = getIntelligenceSourceDefinition('fred-rates-liquidity')!
    const { config } = resolveAndValidateRuntimeConfig({ definition, profile: createDefaultSourceProfile(definition) })
    const fetchText = vi.fn(async (url: string) => {
      if (url.includes('series_id=DGS20')) throw new Error('HTTP 500')
      return JSON.stringify({ observations: [{ date: '2026-11-19', value: '4.4' }] })
    })

    const records = await metricRestApiAdapter.collect({ config, runId: 'run-fred', fetchText })

    // 29 条目标里 DGS20 那一条失败 → 28 条照常入库（2026-12-12 起的日频读数也算目标）。
    expect(records).toHaveLength(28)
    expect(records.some((record) => record.payloadMetaJson?.includes('DGS20'))).toBe(false)
    // 别的序列照旧在：缺的那一条不是整轮的结论。
    expect(records.some((record) => record.payloadMetaJson?.includes('DGS10'))).toBe(true)
  })

  it('fails the run when no target answered, so an empty run is never read as a healthy one', async () => {
    const definition = getIntelligenceSourceDefinition('fred-rates-liquidity')!
    const { config } = resolveAndValidateRuntimeConfig({ definition, profile: createDefaultSourceProfile(definition) })
    const fetchText = vi.fn(async () => { throw new Error('HTTP 503') })

    await expect(metricRestApiAdapter.collect({ config, runId: 'run-fred', fetchText }))
      .rejects.toThrow(/all 29 metric targets failed/)
  })
})

function loadFixture(name: string): string {
  const roots = [
    path.join(__dirname, '../../../../../capabilities/macro-research/adapters/fixtures'),
    path.join(__dirname, '../../../../../capabilities/data-sources/adapters/fixtures')
  ]
  for (const root of roots) {
    try { return readFileSync(path.join(root, name), 'utf8') } catch { /* try next */ }
  }
  throw new Error(`fixture not found: ${name}`)
}

function macroFixtureForSource(sourceId: (typeof MACRO_SOURCE_IDS)[number]): string {
  switch (sourceId) {
    case 'bls-economic-series':
      return 'bls-cpi-hot-sample.json'
    case 'bea-economic-series':
      return 'bea-pce-hot-sample.json'
    case 'fred-rates-liquidity':
      return 'fred-yields-rising-sample.json'
    case 'treasury-fiscal-data':
      return 'treasury-tga-rising-sample.json'
  }
}

function macroPayloadMetaForSource(sourceId: (typeof MACRO_SOURCE_IDS)[number], fixtureName: string): string | undefined {
  if (sourceId === 'fred-rates-liquidity') {
    return JSON.stringify({ seriesId: 'DGS10', metricKey: 'US_10Y_YIELD' })
  }
  if (sourceId === 'treasury-fiscal-data') {
    return JSON.stringify({ metricKey: 'US_TGA_BALANCE' })
  }
  if (sourceId === 'bea-economic-series' && fixtureName.includes('gdp')) {
    return JSON.stringify({ metricKey: 'US_GDP_REAL_QOQ_ANNUALIZED' })
  }
  if (sourceId === 'bea-economic-series') {
    return JSON.stringify({ metricKey: 'US_PCE_HEADLINE_YOY' })
  }
  return undefined
}

const createDefaultSourceProfile = (definition: Parameters<typeof createDefaultSourceProfileBase>[0]) =>
  createDefaultSourceProfileBase(definition, productSourceItemReader)
const resolveAndValidateRuntimeConfig = (input: Parameters<typeof resolveAndValidateRuntimeConfigBase>[0]) =>
  resolveAndValidateRuntimeConfigBase(input, productSourceItemReader)
