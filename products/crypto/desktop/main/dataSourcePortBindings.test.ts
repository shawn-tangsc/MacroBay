import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  metricWindowSinkKeys,
  registeredMetricSourceParserOf,
  resetMetricSourceParserRegistryForTests,
  resetMetricWindowSinksForTests
} from '@capabilities/data-sources'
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
})
