import type { SourcesSourceRowsPort } from '@capabilities/data-sources'

/**
 * funds-ledger 的 capital 三格（稳定币、ETF、ETF 备用）源项配置模型。
 *
 * **这一份是唯一出处**：格键（读者存过的格级开关的稳定键）、源、备用行与事实声明都在这里；
 * 组件与测试只从这一份派生，不与产品 `dashboardSourceModules.ts` 各写一遍。
 *
 * `cellKey` 与 `sourceId` 与搬前逐字一致——它们是读者已存设置的主键，换一个字就会让开关静默重置。
 */
export const FUNDS_LEDGER_CAPITAL_MODULE_ID = 'capital' as const

export const FUNDS_LEDGER_CAPITAL_SOURCE_IDS = [
  'defillama-stablecoins',
  'cryptoetf-etf-flows',
  '0xrouter-aggregate-provider'
] as const

export type FundsLedgerCapitalSourceId = (typeof FUNDS_LEDGER_CAPITAL_SOURCE_IDS)[number]

export type FundsLedgerCapitalCell = Readonly<{
  cellKey: string
  sourceId: FundsLedgerCapitalSourceId
  /** 格名文案键（备用行与主行拆开写；同组卡头取组内第一格的格名）。 */
  labelKey: string
  /** 这一行是主源的备用回落（默认关；同组互斥开一个关其余）。 */
  fallback?: boolean
  /** 这一格要的是哪个事实（声明给解析侧；界面不写死供应商）。 */
  fact?: string
  /** 画图时才读的源（`collection: 'none'`）：第二行只写「按需读取」，不画频率控件。 */
  onDemand?: boolean
}>

export type FundsLedgerCapitalCellGroup = Readonly<{
  key: string
  labelKey: string
  cells: readonly FundsLedgerCapitalCell[]
}>

/**
 * 格名在旧屏里是中文字面量（`dashboardSourceModules.ts` 的 `['稳定币', …]` 等），
 * 英文界面也同样显示这份字面量。搬包先按原样收进包内两语表（en-US 同字），
 * 保证「模块内容与旧屏逐项等价」；要本地化是另一笔可见变化，由界面设计复签。
 */
export const FUNDS_LEDGER_CAPITAL_MODULE = Object.freeze({
  id: FUNDS_LEDGER_CAPITAL_MODULE_ID,
  titleKey: 'fundsLedger.settings.capital.title',
  cells: Object.freeze([
    Object.freeze({
      cellKey: 'stablecoin',
      sourceId: 'defillama-stablecoins',
      labelKey: 'fundsLedger.settings.capital.cells.stablecoin'
    }),
    Object.freeze({
      cellKey: 'etf',
      sourceId: 'cryptoetf-etf-flows',
      labelKey: 'fundsLedger.settings.capital.cells.etf',
      fact: 'etf-net-flow'
    }),
    Object.freeze({
      cellKey: 'etf-fallback',
      sourceId: '0xrouter-aggregate-provider',
      labelKey: 'fundsLedger.settings.capital.cells.etfFallback',
      fallback: true
    })
  ]) satisfies readonly FundsLedgerCapitalCell[],
  sourceIds: Object.freeze([...FUNDS_LEDGER_CAPITAL_SOURCE_IDS])
})

/** 全局格 id：`<moduleId>:<cellKey>`（与搬前逐字一致）。 */
export function fundsLedgerCapitalCellId(cell: FundsLedgerCapitalCell): string {
  return `${FUNDS_LEDGER_CAPITAL_MODULE_ID}:${cell.cellKey}`
}

/** 格 id → 格；写选择时用。 */
const CELL_BY_ID: ReadonlyMap<string, FundsLedgerCapitalCell> = new Map(
  FUNDS_LEDGER_CAPITAL_MODULE.cells.map((cell) => [fundsLedgerCapitalCellId(cell), cell])
)

export function fundsLedgerCapitalCellById(cellId: string): FundsLedgerCapitalCell | undefined {
  return CELL_BY_ID.get(cellId)
}

/**
 * 同组候选源按「去掉 `-fallback` 后缀」的格键归组；组名取组内第一格的格名。
 * 顺序与旧屏 `cellGroupsOf` 一致（数组顺序，不排序）。
 */
export function fundsLedgerCapitalCellGroups(): readonly FundsLedgerCapitalCellGroup[] {
  const groups: { key: string; labelKey: string; cells: FundsLedgerCapitalCell[] }[] = []
  for (const cell of FUNDS_LEDGER_CAPITAL_MODULE.cells) {
    const baseKey = cell.cellKey.endsWith('-fallback') ? cell.cellKey.slice(0, -'-fallback'.length) : cell.cellKey
    const found = groups.find((group) => group.key === baseKey)
    if (found === undefined) groups.push({ key: baseKey, labelKey: cell.labelKey, cells: [cell] })
    else found.cells.push(cell)
  }
  return groups
}

/** 格启用默认值：缺键按「主格开、备用行关」。 */
export function fundsLedgerCapitalCellEnabled(value: boolean | undefined, fallback: boolean): boolean {
  return value ?? !fallback
}

/**
 * 「采集与数据」行上那对锚点（`data-setting-key` / `data-setting-template` / `data-source-row`）。
 * 与旧屏 `sourceSettingRows.ts` 逐字一致：模板常量在这里是包内常量，不 import 产品设置注册表。
 */
export const FUNDS_LEDGER_SOURCE_ROW_TEMPLATES = Object.freeze({
  enabled: 'setting:sources.enabled@<sourceId>',
  collectionPreset: 'setting:sources.collection-preset@<sourceId>'
} as const)

export const fundsLedgerSettingsSourceRows: SourcesSourceRowsPort = Object.freeze({
  templates: FUNDS_LEDGER_SOURCE_ROW_TEMPLATES,
  // `cellRow` 只取 `attributes`；`view` 是端口形状的一部分，按「可见」最小实现。
  view: () => ({ descriptor: {}, value: undefined, visible: true }),
  attributes: (template: string, sourceId: string) => ({
    'data-setting-key': template.replace('<sourceId>', sourceId),
    'data-setting-template': template,
    'data-source-row': sourceId
  })
})

/** 三格背后的站点与端点（manifest `sources` 与设置面绑定的那一份）。 */
export const FUNDS_LEDGER_CAPITAL_SOURCE_SITES = Object.freeze({
  'defillama-stablecoins': Object.freeze({ source: 'defillama', endpoint: 'https://stablecoins.llama.fi/stablecoins' }),
  'cryptoetf-etf-flows': Object.freeze({
    source: 'cryptoetf',
    endpoint: 'https://api.cryptoetf.today/api/v1/flows/{asset}/funds'
  }),
  '0xrouter-aggregate-provider': Object.freeze({
    source: '0xrouter',
    endpoint: 'https://0xrouter.app/cexdata/etf/{asset}/flow-history'
  })
} as const)
