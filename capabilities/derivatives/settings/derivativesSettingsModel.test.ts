import { describe, expect, it } from 'vitest'

import {
  DERIVATIVES_SETTINGS_CELL_SOURCE,
  DERIVATIVES_SETTINGS_GROUPS,
  DERIVATIVES_SETTINGS_SOURCE_IDS,
  derivativesSettingsCellIdOf
} from './derivativesSettingsModel'

/**
 * S4 的源项清单纯数据守卫：格键、格 id、源 id、按需读标记必须与旧产品
 * `dashboardSourceModules` 的 positioning/quotes 行逐值相同——同一份数据渲染、
 * 同一格 id 写入，不能因为搬家重命名任何一个键。
 */
describe('derivatives 设置清单（S4）', () => {
  it('positioning 四格 + quotes 的 BTC/ETH/纳指三格，名称与旧屏逐字一致', () => {
    const shape = DERIVATIVES_SETTINGS_GROUPS.map((group) => ({
      id: group.id,
      titleKey: group.titleKey,
      cells: group.cells.map((cell) => [
        cell.labelKey, cell.cellKey, cell.sourceId, cell.onDemand === true
      ])
    }))
    expect(shape).toEqual([
      {
        id: 'positioning',
        titleKey: 'positioning.title',
        cells: [
          ['settings.cells.oi', 'oi', 'binance-futures-positioning', false],
          ['settings.cells.funding', 'funding', 'binance-futures-positioning', false],
          ['settings.cells.ratio', '多空比', '0xrouter-futures-long-short-ratio', true],
          ['settings.cells.liquidation', '清算地图', '0xrouter-futures-liquidation-map', true]
        ]
      },
      {
        id: 'quotes',
        titleKey: 'settings.dashboardModuleTitles.marketState',
        cells: [
          ['settings.cells.btc', 'btc', 'binance-futures-positioning', false],
          ['settings.cells.eth', 'eth', 'binance-futures-positioning', false],
          ['settings.cells.ndx', 'ndx', 'binance-futures-positioning', false]
        ]
      }
    ])
  })

  it('全局格 id 与旧表相同（模块 + 格键），无重复', () => {
    const ids = DERIVATIVES_SETTINGS_GROUPS.flatMap((group) =>
      group.cells.map((cell) => derivativesSettingsCellIdOf(group.id, cell)))
    expect(ids).toEqual([
      'positioning:oi',
      'positioning:funding',
      'positioning:多空比',
      'positioning:清算地图',
      'quotes:btc',
      'quotes:eth',
      'quotes:ndx'
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('格 id → 源 id 映射与格表一一对应', () => {
    const entries = DERIVATIVES_SETTINGS_GROUPS.flatMap((group) =>
      group.cells.map((cell) => [
        derivativesSettingsCellIdOf(group.id, cell), cell.sourceId
      ] as const))
    expect(Object.entries(DERIVATIVES_SETTINGS_CELL_SOURCE)).toEqual(entries)
  })

  it('声明的源项恰好是 manifest 要补的三条，顺序稳定', () => {
    expect([...DERIVATIVES_SETTINGS_SOURCE_IDS]).toEqual([
      'binance-futures-positioning',
      '0xrouter-futures-long-short-ratio',
      '0xrouter-futures-liquidation-map'
    ])
  })
})
