/**
 * 宏观指标源的适配器配置契约（按 `requestMode` 区分请求形状）。
 *
 * 数据表（[secret]/BEA/FRED/财政部各自的序列清单与端点）由产品/能力包声明，经源定义的
 * `adapterConfig` 注入；data-sources 只依赖这里的形状与判据，不持有任何具体序列。
 */
export type MacroMetricKind =
  | 'inflation'
  | 'employment'
  | 'growth'
  | 'liquidity'
  | 'treasury-yield'
  | 'dollar'
  | 'rate'
  /**
   * 信用利差与波动率各占一个值（用户 2026-12-12 批的三条领先读数）：
   * 利差和收益率、美元不是同一种东西（单位、读法、阈值都不同），塞进 `rate` 或 `dollar`
   * 只会让下游按「利率」解释一个 300bp 的信用利差。
   */
  | 'credit-spread'
  | 'volatility'

export type MacroComparisonBasis =
  | 'actual-vs-forecast'
  | 'actual-vs-previous'
  | 'period-change'
  | 'level'

export type MacroSeriesDefinition = {
  key: string
  metricName: string
  metricKind: MacroMetricKind
  comparisonBasis: MacroComparisonBasis
  frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly'
  unit?: string
  providerSeriesId?: string
  dataset?: string
  table?: string
  lineCode?: string
}

export type MacroTreasuryEndpointDefinition = {
  key: string
  metricName: string
  metricKind: MacroMetricKind
  comparisonBasis: MacroComparisonBasis
  frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly'
  unit?: string
  path: string
  fields: string[]
  filters: string[]
  sort: string
  pageSize: number
  valueField: string
}

export type MacroRequestMode = 'bls-series' | 'bea-dataset' | 'fred-series' | 'treasury-filtered'

export type MacroSourceAdapterConfig = {
  endpointUrl: string
  requestMode: MacroRequestMode
  freshnessWindowMs: number
  releaseCadence: 'daily' | 'weekly' | 'monthly' | 'quarterly'
  series?: MacroSeriesDefinition[]
  treasuryEndpoints?: MacroTreasuryEndpointDefinition[]
  requestDefaults?: Record<string, string | number | boolean>
}

const MACRO_REQUEST_MODES: ReadonlySet<string> = new Set<MacroRequestMode>([
  'bls-series',
  'bea-dataset',
  'fred-series',
  'treasury-filtered'
])

const MS_PER_DAY = 24 * 60 * 60 * 1000

export function isMacroRequestMode(value: unknown): value is MacroRequestMode {
  return typeof value === 'string' && MACRO_REQUEST_MODES.has(value)
}

/**
 * 这条源项是不是宏观指标适配器：判据只看注入配置里的 `requestMode`，
 * 不按 sourceId 查清单——清单归产品/能力包。
 */
export function isMacroSourceAdapterConfig(adapterConfig: Readonly<Record<string, unknown>> | undefined): boolean {
  return isMacroRequestMode(adapterConfig?.requestMode)
}

/** 未在配置里写死时，按请求形状给的默认新鲜度窗口（与各数据源声明一致）。 */
export function macroDefaultFreshnessWindowMs(
  adapterConfig: Readonly<Record<string, unknown>> | undefined
): number | undefined {
  const mode = adapterConfig?.requestMode
  if (!isMacroRequestMode(mode)) return undefined
  return mode === 'bls-series' || mode === 'bea-dataset' ? 45 * MS_PER_DAY : 7 * MS_PER_DAY
}
