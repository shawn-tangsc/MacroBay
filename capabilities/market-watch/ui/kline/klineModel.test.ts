import { describe, expect, it } from 'vitest'

import { unavailableKlineResult as unavailableResult, type KlineQueryResult, type UserDrawing } from '../../kline/klineContracts'
import {
  diffUserDrawings,
  hasGaps,
  klineQueryInput,
  klineQueryWindow,
  klineStatusOf,
  missingBarsTotal,
  pluginDrawingsOf,
  userDrawingsFromPlugin
} from './klineModel'

const NOW = Date.parse('2026-12-26T04:00:00.000Z')

const resultOf = (overrides: Partial<KlineQueryResult>): KlineQueryResult => ({
  state: 'available',
  symbol: 'BTCUSDT',
  interval: '5m',
  retentionDays: 120,
  asOfMs: NOW,
  bars: [],
  coverage: { fromMs: 0, toMs: 0, expectedBars: 0, presentBars: 0 },
  gaps: [],
  caveats: [],
  quote: { state: 'unavailable', sourceId: 'binance-futures-positioning', failureCode: 'transport-unavailable' },
  ...overrides
})

describe('K-line UI 模型', () => {
  it('窗口按周期对齐，长度是可见根数 × 周期', () => {
    const window = klineQueryWindow('5m', NOW + 17_000, 10)
    expect(window.toMs % 300_000).toBe(0)
    expect(window.toMs).toBe(Math.floor((NOW + 17_000) / 300_000) * 300_000)
    expect(window.toMs - window.fromMs).toBe(10 * 300_000)
  })

  it('输入窗口带上品种与周期，不写死时间', () => {
    const input = klineQueryInput('ETHUSDT', '1h', NOW, 4)
    expect(input.symbol).toBe('ETHUSDT')
    expect(input.interval).toBe('1h')
    expect(input.toMs - input.fromMs).toBe(4 * 3_600_000)
  })

  it('读口失败给 unavailable 兜底，不伪造 bars 与报价', () => {
    const result = unavailableResult({ symbol: 'BTCUSDT', interval: '1m', fromMs: 0, toMs: NOW }, 'ipc-unavailable', NOW)
    expect(result.state).toBe('unavailable')
    expect(result.failureCode).toBe('ipc-unavailable')
    expect(result.bars).toEqual([])
    expect(result.retentionDays).toBe(30)
    expect(result.quote.state).toBe('unavailable')
  })

  it('断档按缺的根数合计，有缺才算 gap', () => {
    const withGap = resultOf({ gaps: [{ fromMs: 1, toMs: 2, missingBars: 3 }, { fromMs: 5, toMs: 6, missingBars: 2 }] })
    expect(missingBarsTotal(withGap.gaps)).toBe(5)
    expect(hasGaps(withGap)).toBe(true)
    expect(klineStatusOf(withGap)).toBe('gap')
    expect(klineStatusOf(resultOf({ caveats: ['source-disabled'] }))).toBe('disabled')
    expect(klineStatusOf(resultOf({ state: 'empty' }))).toBe('empty')
  })

  it('插件画线 ↔ 用户模型往返保留品种、类型、锚点与创建时刻；非本页工具被丢弃', () => {
    const user: UserDrawing = {
      id: 'd1', origin: 'user', symbol: 'BTCUSDT', kind: 'trend-line',
      anchors: [{ timeMs: 1_790_000_000_000, price: '46300.5' }, { timeMs: 1_790_003_600_000, price: '46600' }],
      createdAtMs: 1000, updatedAtMs: 1000
    }
    const plugin = pluginDrawingsOf([user])
    expect(plugin[0]?.points[0]).toEqual({ time: 1_790_000_000, price: 46300.5 })
    const back = userDrawingsFromPlugin([
      ...plugin,
      { id: 'other', kind: 'fib-retracement', points: [{ time: 1, price: 2 }, { time: 2, price: 3 }] }
    ], 'BTCUSDT', new Map([[user.id, user]]), NOW)
    expect(back).toEqual([{ ...user, updatedAtMs: NOW }])

    const horizontal = userDrawingsFromPlugin([{
      id: 'h1', kind: 'horizontal-line', points: [{ time: 1_790_000_000, price: 102.25 }]
    }], 'ETHUSDT', new Map(), NOW)
    expect(horizontal[0]).toMatchObject({
      id: 'h1', origin: 'user', symbol: 'ETHUSDT', kind: 'horizontal',
      anchors: [{ timeMs: 1_790_000_000_000, price: '102.25' }], createdAtMs: NOW, updatedAtMs: NOW
    })
  })

  it('diff 分清新画、改点和被删的线', () => {
    const base: UserDrawing = {
      id: 'a', origin: 'user', symbol: 'BTCUSDT', kind: 'horizontal',
      anchors: [{ timeMs: 1, price: '100' }], createdAtMs: 1, updatedAtMs: 1
    }
    const moved: UserDrawing = { ...base, anchors: [{ timeMs: 1, price: '101' }], updatedAtMs: 2 }
    const added: UserDrawing = { ...base, id: 'b' }
    const diff = diffUserDrawings([base], [moved, added])
    expect(diff.saves.map(item => item.id)).toEqual(['a', 'b'])
    expect(diff.deletes).toEqual([])
    expect(diffUserDrawings([base, added], [base]).deletes).toEqual(['b'])
    expect(diffUserDrawings([base], [base]).saves).toEqual([])
  })
})
