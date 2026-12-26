import { describe, expect, it } from 'vitest'
import { OVERLAY_SPECS } from 'lightweight-charts-drawing'

import { USER_DRAWING_KINDS } from '../../kline/klineContracts'
import { resolveMarketKlineText } from '../../i18n/klineText'
import {
  KLINE_DRAWING_GROUPS,
  KLINE_DRAWING_POINT_COUNTS,
  KLINE_DRAWING_TOOL_ORDER,
  KLINE_INDICATOR_CATEGORY_ORDER
} from './klineModel'
import {
  KLINE_LIBRARY_INDICATORS
} from './klineLibraryIndicatorCatalog'
import {
  KLINE_LIBRARY_CALCULATORS
} from './klineLibraryIndicators.generated'
import {
  computeLibraryIndicators,
  libraryIndicatorEntry,
  KLINE_LIBRARY_INDICATOR_COUNT
} from './klineLibraryIndicators'
import type { KlineBarValues } from './klineModel'

const NOW = Date.parse('2026-12-26T12:00:00.000Z')
const bars: readonly KlineBarValues[] = Array.from({ length: 200 }, (_, index) => {
  const close = 100 + Math.sin(index / 7) * 3 + index * 0.05
  return {
    openMs: NOW - (200 - index) * 300_000,
    closeMs: NOW - (199 - index) * 300_000,
    open: close - 0.2,
    high: close + 0.6,
    low: close - 0.7,
    close,
    volume: 10 + index,
    sourceId: 'binance-futures-klines'
  }
})

describe('K 线指标库目录', () => {
  it('目录收的是 115 个可用标准指标 + 45 个 K 线形态（不含社区脚本与 3 个需额外数据的标准指标），每个都有计算函数', () => {
    expect(KLINE_LIBRARY_INDICATOR_COUNT).toBe(160)
    expect(KLINE_LIBRARY_INDICATORS).toHaveLength(160)
    expect(new Set(KLINE_LIBRARY_INDICATORS.map(entry => entry.id)).size).toBe(160)
    expect(KLINE_LIBRARY_INDICATORS.every(entry => entry.group === 'standard' || entry.group === 'candlestick')).toBe(true)
    for (const entry of KLINE_LIBRARY_INDICATORS) {
      expect(KLINE_LIBRARY_CALCULATORS[entry.id], entry.id).toBeTypeOf('function')
      expect(libraryIndicatorEntry(entry.id)?.name).toBe(entry.name)
    }
  })

  it('标准指标用库的默认参数能算出结果（SMA / RSI / Supertrend / Ichimoku / Doji）', () => {
    const computed = computeLibraryIndicators(
      bars, ['sma', 'rsi', 'supertrend', 'ichimoku', 'doji'], 'BTCUSDT', '5m'
    )
    expect(computed).toHaveLength(5)
    for (const item of computed) {
      expect(item.failure, item.id).toBeUndefined()
      expect(item.result, item.id).toBeDefined()
    }
  })

  it('单个指标数据不够算不出来时只返回该指标的失败原因，不影响其它指标', () => {
    const computed = computeLibraryIndicators(
      bars.slice(-40), ['auto-fib-extension', 'rsi'], 'BTCUSDT', '5m'
    )
    expect(computed).toHaveLength(2)
    expect(computed[0]?.id).toBe('auto-fib-extension')
    expect(computed[0]?.failure).toBeTruthy()
    expect(computed[0]?.result).toBeUndefined()
    expect(computed[1]?.failure).toBeUndefined()
    expect(computed[1]?.result).toBeDefined()
  })

  it('不认识的指标 id 不产生卡片', () => {
    expect(computeLibraryIndicators(bars, ['not-in-catalog'], 'BTCUSDT', '5m')).toEqual([])
  })

  it('用户改过的参数覆盖库默认值，并随计算结果带给渲染器', () => {
    const computed = computeLibraryIndicators(
      bars, ['sma'], 'BTCUSDT', '5m', { sma: { len: 3 } }
    )
    expect(computed[0]?.inputs.len).toBe(3)
    expect(computed[0]?.inputs.src).toBe('close')
    expect(computed[0]?.failure).toBeUndefined()
  })

  it('用户改过的库指标绘图颜色作为 plot 覆盖项带给渲染器', () => {
    const computed = computeLibraryIndicators(
      bars, ['rsi'], 'BTCUSDT', '5m', {}, { rsi: { plot0: '#ff0000' } }
    )
    expect(computed[0]?.plotOverrides.plot0).toEqual({ color: '#ff0000' })
    expect(computed[0]?.failure).toBeUndefined()
  })

  it('带 fill 的库指标（BOLL）保留 fills 与 fillConfig，交给库渲染器画面积带', () => {
    const computed = computeLibraryIndicators(bars, ['bb'], 'BTCUSDT', '5m')
    expect(computed[0]?.failure).toBeUndefined()
    expect(computed[0]?.entry.fillConfig?.length).toBeGreaterThan(0)
    expect(computed[0]?.result.fills?.length).toBeGreaterThan(0)
  })
})

describe('画线工具目录与后端许可', () => {
  it('UI 的 70 种几何画线和锚点数与后端 USER_DRAWING_KINDS 完全一致（旧 horizontal 别名除外）', () => {
    const backendKinds = Object.fromEntries(
      Object.entries(USER_DRAWING_KINDS).filter(([kind]) => kind !== 'horizontal')
    )
    const uiKinds = Object.fromEntries(
      Object.entries(KLINE_DRAWING_POINT_COUNTS).filter(([kind]) => kind !== 'horizontal')
    )
    expect(Object.keys(uiKinds)).toHaveLength(70)
    expect(uiKinds).toEqual(backendKinds)
  })

  it('70 种几何工具的锚点数与画线库 OVERLAY_SPECS 逐项一致', () => {
    const excluded = new Set(['image', 'table', 'font-icon', 'polyline', 'path', 'brush', 'highlighter', 'ghost-feed', 'bar-pattern'])
    const geometry = Object.values(OVERLAY_SPECS).filter(spec => !spec.textEditable && !excluded.has(spec.kind))
    expect(geometry).toHaveLength(70)
    for (const spec of geometry) {
      expect(KLINE_DRAWING_POINT_COUNTS[spec.kind], spec.kind).toBe(spec.pointCount)
    }
  })

  it('工具面板顺序覆盖全部 70 种，每种都有两语名称', () => {
    expect(KLINE_DRAWING_TOOL_ORDER).toHaveLength(70)
    expect(new Set(KLINE_DRAWING_TOOL_ORDER).size).toBe(70)
    expect([...KLINE_DRAWING_TOOL_ORDER].sort()).toEqual(
      Object.keys(KLINE_DRAWING_POINT_COUNTS).filter(kind => kind !== 'horizontal').sort()
    )
    for (const kind of KLINE_DRAWING_TOOL_ORDER) {
      expect(KLINE_DRAWING_POINT_COUNTS[kind], kind).toBeGreaterThanOrEqual(1)
      expect(resolveMarketKlineText('zh-CN', `tool.${kind}`), kind).not.toBe('')
      expect(resolveMarketKlineText('en-US', `tool.${kind}`), kind).not.toBe('')
    }
  })

  it('画图分组把 70 种工具不重不漏地分成 8 组，并有两语组名', () => {
    const grouped = KLINE_DRAWING_GROUPS.flatMap(group => [...group.kinds])
    expect(grouped).toHaveLength(70)
    expect(new Set(grouped).size).toBe(70)
    expect([...grouped].sort()).toEqual([...KLINE_DRAWING_TOOL_ORDER].sort())
    for (const group of KLINE_DRAWING_GROUPS) {
      expect(group.kinds.length, group.labelKey).toBeGreaterThan(0)
      expect(resolveMarketKlineText('zh-CN', group.labelKey), group.labelKey).not.toBe('')
      expect(resolveMarketKlineText('en-US', group.labelKey), group.labelKey).not.toBe('')
    }
  })

  it('指标分类顺序覆盖目录里的所有分类，且没有多余分类', () => {
    const catalogCategories = new Set(KLINE_LIBRARY_INDICATORS.map(entry => entry.category))
    expect(new Set(KLINE_INDICATOR_CATEGORY_ORDER)).toEqual(catalogCategories)
  })
})
