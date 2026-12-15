import { describe, expect, it } from 'vitest'
import type { MacroMarketSnapshotReading } from '../../../../contracts/macro/macroMarketSnapshotContracts'
import { crossAssetStatusLightTone } from './crossAssetStatusLightTone'

/**
 * 卡头警告灯四档（用户 2026-12-09 定，ui-rules §5）。判据是「**这张卡依赖的源通不通**」，
 * 不是「这一次读数有没有失败」：三条行情线挂了、两条宏观腿还通，是黄不是红。
 *
 * 这张卡的源 = 表里的五行：指数 / BTC / ETH（跨资产快照这一路）+ 美元 / 黄金（宏观快照这一路）。
 * 判定只在一个纯函数里做，卡面不各判一套。
 */
const ROWS = ['dxy', 'gold', 'index', 'btc', 'eth'] as const
type RowId = (typeof ROWS)[number]
type RowState = 'connected' | 'planned' | 'loading'

const rows = (state: RowState = 'connected', patch: Partial<Record<RowId, RowState>> = {}) =>
  ROWS.map(id => ({ id, state: patch[id] ?? state }))

const asOfMs = Date.parse('2026-09-14T12:00:00.000Z')
const macros = (options: Readonly<{ atMs?: number; refused?: 'symbol-not-supported' }> = {}): readonly MacroMarketSnapshotReading[] => [
  {
    seriesId: 'dxy-synthetic', level: 101.42, atMs: options.atMs ?? asOfMs, returns: {},
    ...(options.refused === undefined ? {} : { sourceFailure: options.refused })
  },
  { seriesId: 'xau-usd', level: 3412.55, atMs: options.atMs ?? asOfMs, returns: {} }
]

const base = {
  rows: rows(),
  rowStateOf: (): undefined => undefined,
  snapshot: 'reading' as const,
  indexUnavailable: false,
  quotesStale: false,
  macroUnreachable: false,
  macroReadings: macros(),
  macroAsOfMs: asOfMs
}

describe('卡头警告灯的四档', () => {
  it('五条源里挂了一条 → warn（一个源不通不是整卡红）', () => {
    expect(crossAssetStatusLightTone({
      ...base,
      rowStateOf: (id: string) => id === 'gold' ? 'unreadable' : undefined
    })).toBe('warn')
  })

  it('跨资产那三路读不到、宏观两条腿还通 → warn（契约对不上也是按源算）', () => {
    // 旧判法：`contractMismatch` 一出现就红。可是那只是这一条路不通，美元与黄金照常读数。
    expect(crossAssetStatusLightTone({ ...base, snapshot: 'unreachable' })).toBe('warn')
  })

  it('全不通 → bad', () => {
    // 三条行情线读不到 + 宏观快照没有有效答复：表里五行都拿不到数，这才是红。
    expect(crossAssetStatusLightTone({
      ...base,
      rows: rows('planned'),
      snapshot: 'unreachable',
      macroUnreachable: true,
      macroReadings: []
    })).toBe('bad')
  })

  it('整卡都没接 / 没启用 → muted（不是红：读者要做的是去接线）', () => {
    expect(crossAssetStatusLightTone({
      ...base,
      rowStateOf: () => 'disabled',
      snapshot: 'loading'
    })).toBe('muted')
  })

  it('都通、数据是新的 → ok', () => {
    expect(crossAssetStatusLightTone(base)).toBe('ok')
  })

  it('报价来源留着旧读数 → warn', () => {
    expect(crossAssetStatusLightTone({ ...base, quotesStale: true })).toBe('warn')
  })

  it('宏观读数偏旧 → warn（与行上那句「偏旧」同一处判法）', () => {
    expect(crossAssetStatusLightTone({
      ...base,
      macroReadings: macros({ atMs: asOfMs - 31 * 60_000 })
    })).toBe('warn')
  })

  it('一行被供应商永久拒绝 → warn（那一行调不通，其余照常）', () => {
    expect(crossAssetStatusLightTone({
      ...base,
      macroReadings: macros({ refused: 'symbol-not-supported' })
    })).toBe('warn')
  })

  it('一格没启用、其余都通 → warn', () => {
    expect(crossAssetStatusLightTone({
      ...base,
      rowStateOf: (id: string) => id === 'dxy' ? 'disabled' : undefined
    })).toBe('warn')
  })

  it('指数两路都没有 K 线（这一行画的是未接入）→ warn', () => {
    expect(crossAssetStatusLightTone({ ...base, indexUnavailable: true })).toBe('warn')
  })

  it('不通与未接混在一起 → warn（既不是全不通，也不是全未接）', () => {
    expect(crossAssetStatusLightTone({
      ...base,
      rows: rows('planned', { index: 'connected', btc: 'connected', eth: 'connected' }),
      rowStateOf: (id: string) => id === 'index' || id === 'btc' || id === 'eth' ? 'disabled' : undefined,
      snapshot: 'unreachable',
      macroUnreachable: true,
      macroReadings: []
    })).toBe('warn')
  })

  it('五条源全还在读 → 不亮绿（灰：还没有可判断的源）', () => {
    // 绿＝所有源都通、数据是新。一条都还没回来时亮绿，就是替一个还不存在的结论担保。
    expect(crossAssetStatusLightTone({ ...base, rows: rows('loading'), snapshot: 'loading', macroReadings: [] })).toBe('muted')
  })

  it('三条行情线已读到、宏观还在等 → 也不提前亮绿', () => {
    // 结算了的都通、但还有源没回来：绿要等所有源都结算，先灰（不是红黄，也不是绿）。
    expect(crossAssetStatusLightTone({
      ...base,
      rows: rows('loading', { index: 'connected', btc: 'connected', eth: 'connected' }),
      macroReadings: []
    })).toBe('muted')
  })
})
