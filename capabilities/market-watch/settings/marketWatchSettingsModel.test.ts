import { describe, expect, it } from 'vitest'

import {
  MARKET_WATCH_SETTINGS_CELL_SOURCE,
  MARKET_WATCH_SETTINGS_GROUPS,
  MARKET_WATCH_SETTINGS_SOURCE_IDS,
  marketWatchSettingsCellIdOf
} from './marketWatchSettingsModel'

/**
 * S6 的源项清单纯数据守卫：格键、格 id、源 id 必须与旧产品 `dashboardSourceModules` 的
 * quotes 美元/黄金主备四格逐值相同——同一份数据渲染、同一格 id 写入。
 */
describe('market-watch 设置清单（S6）', () => {
  it('quotes 的美元/黄金主备四格，名称与旧屏逐字一致', () => {
    const shape = MARKET_WATCH_SETTINGS_GROUPS.map((group) => ({
      id: group.id,
      titleKey: group.titleKey,
      cells: group.cells.map((cell) => [cell.labelKey, cell.cellKey, cell.sourceId])
    }))
    expect(shape).toEqual([
      {
        id: 'quotes',
        titleKey: 'settings.dashboardModuleTitles.marketState',
        cells: [
          ['settings.cells.usd', 'usd', 'realmarketapi-market'],
          ['settings.cells.usd-fallback', 'usd-fallback', 'twelve-data-market'],
          ['settings.cells.gold', 'gold', 'realmarketapi-market'],
          ['settings.cells.gold-fallback', 'gold-fallback', 'twelve-data-market']
        ]
      }
    ])
  })

  it('全局格 id 与旧表相同（模块 + 格键），无重复', () => {
    const ids = MARKET_WATCH_SETTINGS_GROUPS.flatMap((group) =>
      group.cells.map((cell) => marketWatchSettingsCellIdOf(group.id, cell)))
    expect(ids).toEqual(['quotes:usd', 'quotes:usd-fallback', 'quotes:gold', 'quotes:gold-fallback'])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('格 id → 源 id 映射与格表一一对应', () => {
    const entries = MARKET_WATCH_SETTINGS_GROUPS.flatMap((group) =>
      group.cells.map((cell) => [marketWatchSettingsCellIdOf(group.id, cell), cell.sourceId] as const))
    expect(Object.entries(MARKET_WATCH_SETTINGS_CELL_SOURCE)).toEqual(entries)
  })

  it('声明的源项恰好是 manifest 的两条，顺序稳定', () => {
    expect([...MARKET_WATCH_SETTINGS_SOURCE_IDS]).toEqual(['realmarketapi-market', 'twelve-data-market'])
  })
})
