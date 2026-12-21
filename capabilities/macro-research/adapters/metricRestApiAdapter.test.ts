import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  createDefaultSourceProfile as createDefaultSourceProfileBase,
  metricRestApiAdapter,
  registerMetricFetchTargetsResolver,
  registerMetricSourceParser,
  registerSourceConfigParser,
  resolveAndValidateRuntimeConfig as resolveAndValidateRuntimeConfigBase
} from '@capabilities/data-sources'
import {
  configureSourceRegistry,
  createConfiguredProviderRegistry,
  createSourceCatalog,
  currentSourceRegistry
} from '@capabilities/data-sources/browser'
import { providerSourceItems, sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import { parseBeaEconomicSeriesPayload } from './metricParsers/beaEconomicSeriesParser'
import { parseBlsEconomicSeriesPayload } from './metricParsers/blsEconomicSeriesParser'
import { parseFredRatesLiquidityPayload } from './metricParsers/fredRatesLiquidityParser'
import { parseTreasuryFiscalDataPayload } from './metricParsers/treasuryFiscalDataParser'
import { resolveMacroMetricFetchTargets } from './resolveMacroMetricFetchTargets'
import { isMacroSourceAdapterConfig } from '../schema/macroMetricAdapterConfig'

/**
 * 宏观四个源经通用 `metricRestApiAdapter` 走通注册表 → 采集 → 解析这一条链。
 *
 * 原文件在 `products/market-intelligence/adapters/`，测的是能力包里的解析器与适配器；
 * 产品绑定（`dataSourcePortBindings`）搬走后，这里按同样的注册方式在能力内自备端口。
 */
configureSourceRegistry({ sourceCatalogEntries, providerSourceItems })
registerMetricSourceParser('bls-economic-series', (payload, config) => parseBlsEconomicSeriesPayload(payload, config))
registerMetricSourceParser('bea-economic-series', (payload, config) => parseBeaEconomicSeriesPayload(payload, config))
registerMetricSourceParser('fred-rates-liquidity', (payload, config, payloadMeta) =>
  parseFredRatesLiquidityPayload(payload, config, payloadMeta?.seriesId))
registerMetricSourceParser('treasury-fiscal-data', (payload, config, payloadMeta) =>
  parseTreasuryFiscalDataPayload(payload, config, payloadMeta?.metricKey))
registerMetricFetchTargetsResolver((config) =>
  isMacroSourceAdapterConfig(config.adapterConfig)
    ? { targets: resolveMacroMetricFetchTargets(config) }
    : undefined)
const MACRO_POLLING_INTERVAL_SEC: Readonly<Record<string, number | undefined>> = Object.freeze({
  manual: undefined,
  balanced: 6 * 60 * 60,
  frequent: 2 * 60 * 60
})
registerSourceConfigParser(({ definition, profile }) => {
  if (!isMacroSourceAdapterConfig(definition.adapterConfig)) return undefined
  const collectionPreset = profile.collectionPreset ?? definition.defaultCollectionPreset
  return { collectionPreset, pollingIntervalSec: MACRO_POLLING_INTERVAL_SEC[collectionPreset] }
})

const allSources = () => createConfiguredProviderRegistry().allSources()
const productSourceItemReader = { get: (id: string) => allSources().find(source => source.sourceId === id), all: () => allSources() }
const sourceCatalog = createSourceCatalog(currentSourceRegistry().sourceCatalogEntries)
const getIntelligenceSourceDefinition = (sourceId: string) => sourceCatalog.get(sourceId)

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

describe('metricRestApiAdapter macro batch collection', () => {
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
    path.join(__dirname, 'fixtures'),
    path.join(__dirname, '../../data-sources/adapters/fixtures')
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
