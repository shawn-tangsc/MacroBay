import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  metricWindowSinkKeys,
  registerMetricWindowSink,
  registeredMetricSourceParserOf,
  resetMetricSourceParserRegistryForTests,
  resetMetricWindowSinksForTests
} from '@capabilities/data-sources/browser'
import {
  createIntelligencePipeline,
  createRawRecordStore
} from '../../../../tools/test-setup/intelligencePipelineTestSupport'
import {
  installDataSourcePortBindings,
  resetDataSourcePortBindingsInstalledForTests
} from './dataSourcePortBindings'

afterEach(() => {
  resetDataSourcePortBindingsInstalledForTests()
  resetMetricWindowSinksForTests()
  resetMetricSourceParserRegistryForTests()
})

describe('生产数据源端口装配（§0）', () => {
  it('生产装配模块装齐各能力解析器，并注入 onMetricWindow 分发 sink（不是只在 tests 里装）', () => {
    installDataSourcePortBindings()
    for (const sourceId of [
      'coingecko-market', 'binance-spot-market', 'defillama-tvl', 'binance-futures-positioning',
      'fred-rates-liquidity', 'alternative-fear-greed'
    ]) {
      expect(registeredMetricSourceParserOf(sourceId), sourceId).toBeTypeOf('function')
    }
    expect(metricWindowSinkKeys()).toEqual(['coingecko-global', 'macro-market'])
    // 再调一次幂等：不抛、关键注册仍在（按 key/覆盖式注册，不叠出重复项）。
    installDataSourcePortBindings()
    expect(registeredMetricSourceParserOf('coingecko-market')).toBeTypeOf('function')
    expect(metricWindowSinkKeys()).toEqual(['coingecko-global', 'macro-market'])
  })

  it('生产入口（productRuntimeEntries 在 bootstrap 前加载的模块）真的调用安装函数', () => {
    const source = readFileSync(join(process.cwd(), 'products/crypto/desktop/main/analysisRuntimeEntry.ts'), 'utf8')
    expect(source).toContain("import { installDataSourcePortBindings } from './dataSourcePortBindings'")
    expect(source).toContain('installDataSourcePortBindings()')
  })

  it('不传 onMetricWindow 时采集管线默认分发到已注册的 coingecko-global sink（回退默认桥会红）', async () => {
    installDataSourcePortBindings()
    expect(metricWindowSinkKeys()).toContain('coingecko-global')
    const seen: Array<Readonly<{ sourceId: string; payloadBody?: string; payloadMetaJson?: string }>> = []
    registerMetricWindowSink('coingecko-global', (input) => { seen.push(input) })
    const rawRecordStore = createRawRecordStore()
    const pipeline = createIntelligencePipeline({ rawRecordStore })
    const updatedAt = Date.parse('2026-12-27T07:27:04.000Z') / 1000
    const payloadBody = JSON.stringify({
      data: {
        updated_at: updatedAt,
        total_market_cap: { usd: 3_210_000_000_000 },
        market_cap_change_percentage_24h_usd: 2.1,
        market_cap_percentage: { btc: 55.4 }
      }
    })
    const record = rawRecordStore.appendRawRecord({
      sourceId: 'coingecko-market', runId: 'run-coingecko', sourceDedupeKey: 'coingecko-global-1',
      payloadFormat: 'json', payloadRefType: 'inline', payloadBody, payloadHash: 'coingecko-global-hash',
      parserVersion: 'metric-rest-api-v1'
    })
    expect(record).toBeDefined()
    const result = await pipeline.normalizeRawRecords({ sourceId: 'coingecko-market' })
    expect(result.processedCount).toBe(1)
    expect(seen).toEqual([{ sourceId: 'coingecko-market', payloadBody }])
  })
})
