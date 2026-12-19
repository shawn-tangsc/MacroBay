import type { DashboardCellShape } from '@capabilities/data-sources'

/**
 * macro-research 的源项格清单（S7）：policy-path 的「利率」格 + quotes 的「美债 10 年期」格。
 *
 * 纯数据：格名/模块名走包内 i18n，格键、源 id 与旧产品表 `dashboardSourceModules` 逐值相同
 * （同一份数据 → 同一格 id 与同一写入 payload）。同模块其余格归各自源项 owner，不在这里。
 */
export const MACRO_SOURCE_SETTINGS_SOURCE_IDS = [
  'policy-path-market',
  'fred-rates-liquidity'
] as const

export type MacroSourceSettingsSourceId = (typeof MACRO_SOURCE_SETTINGS_SOURCE_IDS)[number]

export type MacroSourceCellDefinition = Readonly<{
  labelKey: string
  cellKey: string
  sourceId: MacroSourceSettingsSourceId
}>

export type MacroSourceGroupDefinition = Readonly<{
  id: 'policy-path' | 'quotes'
  titleKey: string
  cells: readonly MacroSourceCellDefinition[]
}>

export const MACRO_SOURCE_CELL_GROUPS: readonly MacroSourceGroupDefinition[] = Object.freeze([
  Object.freeze({
    id: 'policy-path' as const,
    titleKey: 'macroResearch.settings.modules.policyPath',
    cells: Object.freeze([
      Object.freeze({
        labelKey: 'macroResearch.settings.cells.rate',
        cellKey: 'probability',
        sourceId: 'policy-path-market' as const
      })
    ])
  }),
  Object.freeze({
    id: 'quotes' as const,
    titleKey: 'macroResearch.settings.modules.marketState',
    cells: Object.freeze([
      Object.freeze({
        labelKey: 'macroResearch.settings.cells.ust10y',
        cellKey: 'ust10y',
        sourceId: 'fred-rates-liquidity' as const
      })
    ])
  })
])

/** 全局格 id：`<moduleId>:<cellKey>`（与旧表逐值相同）。 */
export function macroSourceCellIdOf(moduleId: string, cell: Readonly<{ cellKey: string }>): string {
  return `${moduleId}:${cell.cellKey}`
}

export const MACRO_SOURCE_CELL_SOURCE: Readonly<Record<string, MacroSourceSettingsSourceId>> =
  Object.freeze(Object.fromEntries(
    MACRO_SOURCE_CELL_GROUPS.flatMap((group) => group.cells.map((cell) => [
      macroSourceCellIdOf(group.id, cell), cell.sourceId
    ]))
  ) as Record<string, MacroSourceSettingsSourceId>)

/** 给共享行控件用的格描述（`cellGroupsOf` 读 label/cellKey/sourceId）。 */
export function macroSourceCellsOf(
  group: MacroSourceGroupDefinition,
  labelOf: (key: string) => string
): readonly DashboardCellShape[] {
  return group.cells.map((cell) => ({
    label: labelOf(cell.labelKey),
    cellKey: cell.cellKey,
    sourceId: cell.sourceId
  }))
}
