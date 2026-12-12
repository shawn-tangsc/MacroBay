/**
 * Locked provider mappings for P0 macro sources (doc 19 / 23).
 * Parsers and request builders must consume these definitions — do not duplicate ids elsewhere.
 */
import { macroRateSeriesRegistry } from '../macro-market/macroMarketSeries'

export const MACRO_SOURCE_IDS = [
  'bls-economic-series',
  'bea-economic-series',
  'fred-rates-liquidity',
  'treasury-fiscal-data'
] as const

export type MacroSourceId = (typeof MACRO_SOURCE_IDS)[number]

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

export function isMacroSourceId(sourceId: string): sourceId is MacroSourceId {
  return (MACRO_SOURCE_IDS as readonly string[]).includes(sourceId)
}

/** BLS Public Data API v2 — seasonally adjusted CPI / labor series (doc 19). */
export const BLS_MACRO_SERIES: MacroSeriesDefinition[] = [
  {
    key: 'US_CPI_HEADLINE_YOY',
    providerSeriesId: 'CUSR0000SA0',
    metricName: 'US CPI Headline YoY',
    metricKind: 'inflation',
    comparisonBasis: 'actual-vs-previous',
    frequency: 'monthly',
    unit: 'percent'
  },
  {
    key: 'US_CPI_CORE_YOY',
    providerSeriesId: 'CUSR0000SA0L1E',
    metricName: 'US CPI Core YoY',
    metricKind: 'inflation',
    comparisonBasis: 'actual-vs-previous',
    frequency: 'monthly',
    unit: 'percent'
  },
  {
    key: 'US_PAYROLLS_NFP',
    providerSeriesId: 'CES0000000001',
    metricName: 'US Nonfarm Payrolls Change',
    metricKind: 'employment',
    comparisonBasis: 'period-change',
    frequency: 'monthly',
    unit: 'thousands'
  },
  {
    key: 'US_UNEMPLOYMENT_RATE',
    providerSeriesId: 'LNS14000000',
    metricName: 'US Unemployment Rate',
    metricKind: 'employment',
    comparisonBasis: 'actual-vs-previous',
    frequency: 'monthly',
    unit: 'percent'
  }
]

/** BEA NIPA dataset/table/line mappings (doc 19 / BEA API TableName conventions). */
export const BEA_MACRO_SERIES: MacroSeriesDefinition[] = [
  {
    key: 'US_GDP_REAL_QOQ_ANNUALIZED',
    dataset: 'NIPA',
    table: 'T10101',
    lineCode: '1',
    metricName: 'US Real GDP QoQ Annualized',
    metricKind: 'growth',
    comparisonBasis: 'actual-vs-previous',
    frequency: 'quarterly',
    unit: 'percent'
  },
  {
    key: 'US_PCE_HEADLINE_YOY',
    dataset: 'NIPA',
    table: 'T20304',
    lineCode: '1',
    metricName: 'US PCE Headline YoY',
    metricKind: 'inflation',
    comparisonBasis: 'actual-vs-previous',
    frequency: 'monthly',
    unit: 'percent'
  },
  {
    key: 'US_PCE_CORE_YOY',
    dataset: 'NIPA',
    table: 'T20304',
    lineCode: '25',
    metricName: 'US PCE Core YoY',
    metricKind: 'inflation',
    comparisonBasis: 'actual-vs-previous',
    frequency: 'monthly',
    unit: 'percent'
  }
]

/**
 * FRED series/observations — canonical rates & liquidity (doc 19).
 *
 * The policy block reads the target range and the effective rate from here rather than scraping
 * them out of statement text: the range is a level, so it needs a time series and an as-of date,
 * and the statement only ever states it as prose.
 */
/**
 * FRED 的采集清单。
 *
 * 国债曲线那 19 条**从登记表派生**（`macroRateSeriesRegistry`：一条序列一行的品种名、期限、FRED 上
 * 的历史起点与实测断档都在那里），这里只把登记表转成采集定义——曲线的档位、名字、历史起点各只有
 * 一份，不在这里再抄一遍。后面五条是非曲线的宏观指标。
 *
 * 同一源扩了 12 条序列（7 → 19）：不是新数据源，`sourceCatalog` / `providerRegistry` 不动。
 */
export const FRED_MACRO_SERIES: MacroSeriesDefinition[] = [
  ...macroRateSeriesRegistry.map((entry): MacroSeriesDefinition => ({
    key: entry.metricKey,
    providerSeriesId: entry.providerSeriesId,
    metricName: entry.metricName,
    metricKind: entry.kind === 'nominal' ? 'treasury-yield' : entry.kind === 'real' ? 'rate' : 'inflation',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'percent'
  })),
  {
    key: 'DXY_PROXY',
    providerSeriesId: 'DTWEXBGS',
    metricName: 'US Dollar Index (Broad) Proxy',
    metricKind: 'dollar',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'index'
  },
  {
    key: 'FED_BALANCE_SHEET',
    providerSeriesId: 'WALCL',
    metricName: 'Fed Balance Sheet Total Assets',
    metricKind: 'liquidity',
    comparisonBasis: 'period-change',
    frequency: 'weekly',
    unit: 'millions-usd'
  },
  {
    key: 'FED_TARGET_RANGE_UPPER',
    providerSeriesId: 'DFEDTARU',
    metricName: 'Fed Funds Target Range Upper',
    metricKind: 'rate',
    comparisonBasis: 'level',
    frequency: 'daily',
    unit: 'percent'
  },
  {
    key: 'FED_TARGET_RANGE_LOWER',
    providerSeriesId: 'DFEDTARL',
    metricName: 'Fed Funds Target Range Lower',
    metricKind: 'rate',
    comparisonBasis: 'level',
    frequency: 'daily',
    unit: 'percent'
  },
  {
    key: 'FED_EFFECTIVE_FUNDS_RATE',
    providerSeriesId: 'EFFR',
    metricName: 'Effective Federal Funds Rate',
    metricKind: 'rate',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'percent'
  },
  /**
   * 三条领先读数 + 两个流动性观察（用户 2026-12-12 批准，走已注册的 FRED，不新增源）。
   *
   * **许可限制（重要，别把原始序列对外分发）**：
   * - `BAMLH0A0HYM2` / `BAMLC0A0CM` 是 ICE BofA 的指数，FRED 上只保留近三年；使用时须署名
   *   ICE Data Indices, LLC，**不得再分发原始序列**——本地展示（本机界面、本机分析）可以。
   * - `VIXCLS` 是 CBOE 的收盘价，须署名 Cboe Global Markets；同样只在本机展示，不再分发。
   * - `DEXJPUS` / `RRPONTSYD` 无额外限制。
   * 本地只落「日频收盘」的点值，不落 ICE/CBOE 的完整原始文档。
   */
  {
    key: 'HY_CREDIT_SPREAD',
    providerSeriesId: 'BAMLH0A0HYM2',
    metricName: 'US High Yield Option-Adjusted Spread',
    metricKind: 'credit-spread',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'percent'
  },
  {
    key: 'IG_CREDIT_SPREAD',
    providerSeriesId: 'BAMLC0A0CM',
    metricName: 'US Corporate Investment Grade Option-Adjusted Spread',
    metricKind: 'credit-spread',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'percent'
  },
  {
    key: 'VIX_CLOSE',
    providerSeriesId: 'VIXCLS',
    metricName: 'CBOE Volatility Index Close',
    metricKind: 'volatility',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'index'
  },
  {
    key: 'USD_JPY',
    providerSeriesId: 'DEXJPUS',
    metricName: 'Japanese Yen to USD Spot Rate',
    metricKind: 'dollar',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'jpy-per-usd'
  },
  /**
   * 隔夜逆回购：**不是 TGA 的重复**。TGA 是财政部在美联储的账户余额，RRP 是美联储逆回购工具的
   * 存量，准备金 ≈ 资产负债表 − TGA − RRP，三者各是一腿；少一条就解释不了流动性去哪了。
   */
  {
    key: 'REVERSE_REPO_BALANCE',
    providerSeriesId: 'RRPONTSYD',
    metricName: 'Overnight Reverse Repurchase Agreements',
    metricKind: 'liquidity',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'billions-usd'
  },
]

/** Treasury Fiscal Data filtered endpoints (doc 19). */
export const TREASURY_MACRO_ENDPOINTS: MacroTreasuryEndpointDefinition[] = [
  {
    key: 'US_TGA_BALANCE',
    metricName: 'Treasury General Account Balance',
    metricKind: 'liquidity',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'millions-usd',
    path: 'v1/accounting/od/operating_cash_balance',
    fields: ['record_date', 'account_type', 'close_today_bal'],
    filters: ['account_type:eq:Treasury General Account'],
    sort: '-record_date',
    pageSize: 10,
    valueField: 'close_today_bal'
  },
  {
    key: 'US_TGA_DEPOSITS',
    metricName: 'Treasury General Account Deposits',
    metricKind: 'liquidity',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'millions-usd',
    path: 'v1/accounting/od/deposits_withdrawals_operating_cash',
    fields: ['record_date', 'account_type', 'transaction_type', 'transaction_today_amt'],
    filters: ['account_type:eq:Treasury General Account', 'transaction_type:eq:Deposits'],
    sort: '-record_date',
    pageSize: 20,
    valueField: 'transaction_today_amt'
  },
  {
    key: 'US_TGA_WITHDRAWALS',
    metricName: 'Treasury General Account Withdrawals',
    metricKind: 'liquidity',
    comparisonBasis: 'period-change',
    frequency: 'daily',
    unit: 'millions-usd',
    path: 'v1/accounting/od/deposits_withdrawals_operating_cash',
    fields: ['record_date', 'account_type', 'transaction_type', 'transaction_today_amt'],
    filters: ['account_type:eq:Treasury General Account', 'transaction_type:eq:Withdrawals'],
    sort: '-record_date',
    pageSize: 20,
    valueField: 'transaction_today_amt'
  }
]

const MS_PER_DAY = 24 * 60 * 60 * 1000

export const BLS_MACRO_ADAPTER_CONFIG: MacroSourceAdapterConfig = {
  endpointUrl: 'https://api.bls.gov/publicAPI/v2/timeseries/data/',
  requestMode: 'bls-series',
  releaseCadence: 'monthly',
  freshnessWindowMs: 45 * MS_PER_DAY,
  series: BLS_MACRO_SERIES,
  requestDefaults: {
    startyear: '2018',
    endyear: '2026',
    latest: true
  }
}

export const BEA_MACRO_ADAPTER_CONFIG: MacroSourceAdapterConfig = {
  endpointUrl: 'https://apps.bea.gov/api/data',
  requestMode: 'bea-dataset',
  releaseCadence: 'monthly',
  freshnessWindowMs: 45 * MS_PER_DAY,
  series: BEA_MACRO_SERIES,
  requestDefaults: {
    method: 'GetData',
    Year: 'ALL'
  }
}

/**
 * 一次取回的观察条数：一整年的交易日。
 *
 * 一天一条、一年约 252 个交易日，取 400 条给假期和修订留出余量，仍然是一次请求一天的额度。
 * 原来的 5 条只够「最新一天 + 前一天」，国债因此只有一天——窗口不是页面上画不画的问题，
 * 是请求里根本没有第二个点。
 */
export const FRED_RATES_WINDOW_OBSERVATIONS = 400

export const FRED_MACRO_ADAPTER_CONFIG: MacroSourceAdapterConfig = {
  endpointUrl: 'https://api.stlouisfed.org/fred/series/observations',
  requestMode: 'fred-series',
  releaseCadence: 'daily',
  freshnessWindowMs: 7 * MS_PER_DAY,
  series: FRED_MACRO_SERIES,
  requestDefaults: {
    file_type: 'json',
    sort_order: 'desc',
    limit: FRED_RATES_WINDOW_OBSERVATIONS
  }
}

export const TREASURY_MACRO_ADAPTER_CONFIG: MacroSourceAdapterConfig = {
  endpointUrl: 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/',
  requestMode: 'treasury-filtered',
  releaseCadence: 'daily',
  freshnessWindowMs: 7 * MS_PER_DAY,
  treasuryEndpoints: TREASURY_MACRO_ENDPOINTS
}

export function macroAdapterConfigForSource(sourceId: MacroSourceId): MacroSourceAdapterConfig {
  switch (sourceId) {
    case 'bls-economic-series':
      return BLS_MACRO_ADAPTER_CONFIG
    case 'bea-economic-series':
      return BEA_MACRO_ADAPTER_CONFIG
    case 'fred-rates-liquidity':
      return FRED_MACRO_ADAPTER_CONFIG
    case 'treasury-fiscal-data':
      return TREASURY_MACRO_ADAPTER_CONFIG
    default:
      throw new Error(`Unknown macro source: ${sourceId}`)
  }
}
