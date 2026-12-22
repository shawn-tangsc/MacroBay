import { describe, expect, it } from 'vitest'

import { linePercentInWindow } from '@capabilities/market-watch/ui'

/**
 * 事件竖线落点（2026-12-10 用户报「CPI 位置不对」之后补的判据）。
 *
 * 坐标只有这一处算：`firstMs..lastMs` 是横轴首尾两格，`zoom` 是视窗百分比。
 * 这条最要紧的性质：**视窗外的时刻返回 `undefined`（不画）**，而不是被夹到边上——
 * 一夹就会把「今晚 21:30 才发布」的事件画在「今天 07:00」的位置上，读者会以为数据错了。
 */
const FIRST = Date.parse('2026-12-09T12:35:00.000Z')
const LAST = Date.parse('2026-12-10T02:35:00.000Z')
const FULL_ZOOM = { start: 0, end: 100 } as const

describe('事件竖线的横坐标', () => {
  it('历史事件：按时刻线性落位（不按索引、不按日期）', () => {
    // 12-09 19:00Z（北京 03:00 的议息）：距首格 6h25m，全窗 14h → 45.83%
    expect(linePercentInWindow({ atMs: Date.parse('2026-12-09T19:00:00.000Z'), firstMs: FIRST, lastMs: LAST, zoom: FULL_ZOOM }))
      .toBeCloseTo(45.8333, 3)
  })

  it('未来事件：落在视窗之外就**不画**，绝不许夹到右边冒充', () => {
    // 12-10 13:30Z = 北京 21:30，在横轴（到 02:35Z）之外。
    expect(linePercentInWindow({ atMs: Date.parse('2026-12-10T13:30:00.000Z'), firstMs: FIRST, lastMs: LAST, zoom: FULL_ZOOM }))
      .toBeUndefined()
  })

  it('太早的事件同样不画', () => {
    expect(linePercentInWindow({ atMs: Date.parse('2026-12-01T00:00:00.000Z'), firstMs: FIRST, lastMs: LAST, zoom: FULL_ZOOM }))
      .toBeUndefined()
  })

  it('缩放后仍按同一套坐标：窗口只截取可见区间，不改事件时刻', () => {
    // 只显示后半段（50–100%）：12-10 00:00Z 在全窗是 81.55%，缩放后 = (81.55-50)/50*100 = 63.10%
    expect(linePercentInWindow({ atMs: Date.parse('2026-12-10T00:00:00.000Z'), firstMs: FIRST, lastMs: LAST, zoom: { start: 50, end: 100 } }))
      .toBeCloseTo(63.0952, 3)
    // 同一时刻在只显示前半段时不该出现（46.4 之外）——说明缩放是截取，不是重算。
    expect(linePercentInWindow({ atMs: Date.parse('2026-12-09T19:00:00.000Z'), firstMs: FIRST, lastMs: LAST, zoom: { start: 50, end: 100 } }))
      .toBeUndefined()
  })

  /**
   * 用户 2026-12-10 报「CPI 落在 06:55」的根因就在这一组：空串时刻解析成 `NaN`，而
   * `NaN < 0` 与 `NaN > 100` 都是 false —— 窗口检查被绕过，`NaN` 被当成坐标返回，
   * 画出来就是一条落在图中间、位置毫无意义的线。三个数都必须先判有限。
   */
  it('没有时刻的事件一律不画（NaN 不许绕过窗口检查）', () => {
    expect(linePercentInWindow({ atMs: Number.NaN, firstMs: FIRST, lastMs: LAST, zoom: FULL_ZOOM })).toBeUndefined()
    // 空串正是库里那批坏行的形状。
    expect(linePercentInWindow({ atMs: Date.parse(''), firstMs: FIRST, lastMs: LAST, zoom: FULL_ZOOM })).toBeUndefined()
  })

  it('首格或末格读不出来时也不画', () => {
    const at = Date.parse('2026-12-09T19:00:00.000Z')
    expect(linePercentInWindow({ atMs: at, firstMs: Number.NaN, lastMs: LAST, zoom: FULL_ZOOM })).toBeUndefined()
    expect(linePercentInWindow({ atMs: at, firstMs: FIRST, lastMs: Number.NaN, zoom: FULL_ZOOM })).toBeUndefined()
  })
})
