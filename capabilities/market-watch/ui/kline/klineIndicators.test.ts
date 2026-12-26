import { describe, expect, it } from 'vitest'

import type { KlineBarValues } from './klineModel'
import { computeKlineIndicators, lastIndicatorValue } from './klineIndicators'
import { KLINE_FAVORITE_CONFIG_DEFAULTS } from './klineIndicatorSettings'

const bars = (count: number): KlineBarValues[] => Array.from({ length: count }, (_, index) => {
  const base = 100 + Math.sin(index / 3) * 5
  return {
    openMs: 1_700_000_000_000 + index * 60_000, closeMs: 1_700_000_060_000 + index * 60_000,
    open: base, high: base + 2, low: base - 2, close: base + (index % 2 === 0 ? 0.5 : -0.5),
    volume: 10 + index, sourceId: 'binance-futures-klines'
  }
})

describe('K 线指标计算（第三方库）', () => {
  it('文档列出的 MA/EMA/BOLL/MACD/RSI/KDJ/ATR 都能算出有效序列', () => {
    const result = computeKlineIndicators(bars(80), {
      MA: true, EMA: true, BOLL: true, MACD: true, RSI: true, KDJ: true, ATR: true, MAVOL: false
    })
    expect(Object.keys(result).sort()).toEqual(['ATR', 'BOLL', 'EMA', 'KDJ', 'MA', 'MACD', 'RSI'])
    expect(result.MA?.lines.map(line => line.key)).toEqual(['ma-0-5', 'ma-1-10'])
    expect(result.BOLL?.lines.map(line => line.key)).toEqual(['boll-mid', 'boll-up', 'boll-low'])
    expect(result.MACD?.lines.map(line => line.key)).toEqual(['macd-hist', 'macd-dif', 'macd-dea'])
    expect(result.KDJ?.lines.map(line => line.key)).toEqual(['kdj-k', 'kdj-d', 'kdj-j'])
    for (const computation of Object.values(result)) {
      for (const line of computation.lines) {
        expect(line.points.length).toBe(80)
        expect(lastIndicatorValue(line)).not.toBeNull()
      }
    }
  })

  it('关掉的指标不计算；没有 K 线时什么都不算', () => {
    expect(computeKlineIndicators(bars(80), {
      MA: true, EMA: false, BOLL: false, MACD: false, RSI: false, KDJ: false, ATR: false, MAVOL: false
    })).toEqual({ MA: expect.anything() })
    expect(computeKlineIndicators([], {
      MA: true, EMA: true, BOLL: true, MACD: true, RSI: true, KDJ: true, ATR: true, MAVOL: false
    })).toEqual({})
  })

  it('常用预设的自定义参数与颜色真正传给计算与图例（MA 三根线 7/25/60 + 颜色）', () => {
    const result = computeKlineIndicators(
      bars(80),
      { MA: true, EMA: false, BOLL: true, MACD: false, RSI: true, KDJ: false, ATR: false, MAVOL: false },
      {
        ...KLINE_FAVORITE_CONFIG_DEFAULTS,
        MA: { kind: 'lines', lines: [{ period: 7, color: '#ff0000' }, { period: 25 }, { period: 60 }] },
        BOLL: { kind: 'boll', period: 20, mult: 2, colors: { mid: '#00ff00' } },
        RSI: { kind: 'lines', lines: [{ period: 7 }] }
      }
    )
    expect(result.MA?.lines.map(line => line.key)).toEqual(['ma-0-7', 'ma-1-25', 'ma-2-60'])
    expect(result.MA?.lines.map(line => line.labelParams?.period)).toEqual([7, 25, 60])
    expect(result.MA?.lines[0]?.color).toBe('#ff0000')
    expect(result.MA?.lines[1]?.color).toBeUndefined()
    expect(result.BOLL?.lines[0]?.color).toBe('#00ff00')
    expect(result.RSI?.lines[0]?.key).toBe('rsi-0-7')
    expect(result.RSI?.lines[0]?.labelParams?.period).toBe(7)
  })
})
