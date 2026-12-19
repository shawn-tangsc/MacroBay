/**
 * derivatives 的源项设置清单（S4）：positioning 四格 + quotes 的 BTC / ETH / 纳指三格。
 *
 * 纯数据：格名走包内 `i18n`，格键、源 id、按需读标记与旧产品表 `dashboardSourceModules`
 * 逐值相同（同一份数据 → 同一格 id 与同一写入 payload）。模块本身按能力归位；quotes 的
 * 美元/黄金/美债几格仍归市场状态与宏观能力，不在这里。
 */
export const DERIVATIVES_SETTINGS_SOURCE_IDS = [
  'binance-futures-positioning',
  '0xrouter-futures-long-short-ratio',
  '0xrouter-futures-liquidation-map'
] as const

export type DerivativesSettingsSourceId = (typeof DERIVATIVES_SETTINGS_SOURCE_IDS)[number]

export type DerivativesSettingsCellDefinition = Readonly<{
  /** 包内 i18n 键（格名） */
  labelKey: string
  /** 格键（`<moduleId>:<cellKey>` 的后半；与旧表相同） */
  cellKey: string
  sourceId: DerivativesSettingsSourceId
  /** 按需读的源（collection: none）：第二行只写「按需读取」，不画频率控件 */
  onDemand?: true
}>

export type DerivativesSettingsGroupDefinition = Readonly<{
  id: 'positioning' | 'quotes'
  /** 包内 i18n 键（模块卡标题） */
  titleKey: string
  cells: readonly DerivativesSettingsCellDefinition[]
}>

export const DERIVATIVES_SETTINGS_GROUPS: readonly DerivativesSettingsGroupDefinition[] = Object.freeze([
  Object.freeze({
    id: 'positioning',
    titleKey: 'positioning.title',
    cells: Object.freeze([
      Object.freeze({ labelKey: 'settings.cells.oi', cellKey: 'oi', sourceId: 'binance-futures-positioning' as const }),
      Object.freeze({ labelKey: 'settings.cells.funding', cellKey: 'funding', sourceId: 'binance-futures-positioning' as const }),
      Object.freeze({ labelKey: 'settings.cells.ratio', cellKey: '多空比', sourceId: '0xrouter-futures-long-short-ratio' as const, onDemand: true as const }),
      Object.freeze({ labelKey: 'settings.cells.liquidation', cellKey: '清算地图', sourceId: '0xrouter-futures-liquidation-map' as const, onDemand: true as const })
    ])
  }),
  Object.freeze({
    id: 'quotes',
    titleKey: 'settings.dashboardModuleTitles.marketState',
    cells: Object.freeze([
      Object.freeze({ labelKey: 'settings.cells.btc', cellKey: 'btc', sourceId: 'binance-futures-positioning' as const }),
      Object.freeze({ labelKey: 'settings.cells.eth', cellKey: 'eth', sourceId: 'binance-futures-positioning' as const }),
      Object.freeze({ labelKey: 'settings.cells.ndx', cellKey: 'ndx', sourceId: 'binance-futures-positioning' as const })
    ])
  })
])

/** 全局格 id：`<moduleId>:<cellKey>`（与旧表逐值相同）。 */
export function derivativesSettingsCellIdOf(moduleId: string, cell: Readonly<{ cellKey: string }>): string {
  return `${moduleId}:${cell.cellKey}`
}

/** 页面要看的源项（按格去重，顺序稳定）。 */
export const DERIVATIVES_SETTINGS_SOURCE_SET: ReadonlySet<DerivativesSettingsSourceId> =
  new Set(DERIVATIVES_SETTINGS_SOURCE_IDS)

/** 格 id → 源 id：两次写（启停 + 选中）用同一张表，不在组件里另写一份。 */
export const DERIVATIVES_SETTINGS_CELL_SOURCE: Readonly<Record<string, DerivativesSettingsSourceId>> =
  Object.freeze(Object.fromEntries(
    DERIVATIVES_SETTINGS_GROUPS.flatMap((group) => group.cells.map((cell) => [
      `${group.id}:${cell.cellKey}`, cell.sourceId
    ]))
  ) as Record<string, DerivativesSettingsSourceId>)
