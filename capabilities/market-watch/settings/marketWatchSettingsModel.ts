/**
 * market-watch 的源项设置清单（S6）：quotes 的美元/黄金主备四格。
 *
 * 纯数据：格名走包内 `i18n`，格键、源 id 与旧产品表 `dashboardSourceModules` 逐值相同
 * （同一份数据 → 同一格 id 与同一写入 payload）。quotes 的 BTC/ETH/纳指三格归 derivatives、
 * 美债十年期归 macro-research，不在这里。
 */
export const MARKET_WATCH_SETTINGS_SOURCE_IDS = [
  'realmarketapi-market',
  'twelve-data-market',
  'binance-xau-futures',
  'binance-xau-spot'
] as const

export type MarketWatchSettingsSourceId = (typeof MARKET_WATCH_SETTINGS_SOURCE_IDS)[number]

export type MarketWatchSettingsCellDefinition = Readonly<{
  /** 包内 i18n 键（格名） */
  labelKey: string
  /** 格键（`<moduleId>:<cellKey>` 的后半；与旧表相同） */
  cellKey: string
  sourceId: MarketWatchSettingsSourceId
}>

export type MarketWatchSettingsGroupDefinition = Readonly<{
  id: 'quotes'
  /** 包内 i18n 键（模块卡标题） */
  titleKey: string
  cells: readonly MarketWatchSettingsCellDefinition[]
}>

export const MARKET_WATCH_SETTINGS_GROUPS: readonly MarketWatchSettingsGroupDefinition[] = Object.freeze([
  Object.freeze({
    id: 'quotes',
    titleKey: 'settings.dashboardModuleTitles.marketState',
    cells: Object.freeze([
      Object.freeze({ labelKey: 'settings.cells.usd', cellKey: 'usd', sourceId: 'realmarketapi-market' as const }),
      Object.freeze({ labelKey: 'settings.cells.usd-fallback', cellKey: 'usd-fallback', sourceId: 'twelve-data-market' as const }),
      Object.freeze({ labelKey: 'settings.cells.gold', cellKey: 'gold', sourceId: 'binance-xau-futures' as const }),
      Object.freeze({ labelKey: 'settings.cells.gold-fallback', cellKey: 'gold-fallback', sourceId: 'binance-xau-spot' as const })
    ])
  })
])

/** 全局格 id：`<moduleId>:<cellKey>`（与旧表逐值相同）。 */
export function marketWatchSettingsCellIdOf(moduleId: string, cell: Readonly<{ cellKey: string }>): string {
  return `${moduleId}:${cell.cellKey}`
}

/** 页面要看的源项（按格去重，顺序稳定）。 */
export const MARKET_WATCH_SETTINGS_SOURCE_SET: ReadonlySet<MarketWatchSettingsSourceId> =
  new Set(MARKET_WATCH_SETTINGS_SOURCE_IDS)

/** 格 id → 源 id：两次写（启停 + 选中）用同一张表，不在组件里另写一份。 */
export const MARKET_WATCH_SETTINGS_CELL_SOURCE: Readonly<Record<string, MarketWatchSettingsSourceId>> =
  Object.freeze(Object.fromEntries(
    MARKET_WATCH_SETTINGS_GROUPS.flatMap((group) => group.cells.map((cell) => [
      `${group.id}:${cell.cellKey}`, cell.sourceId
    ]))
  ) as Record<string, MarketWatchSettingsSourceId>)
