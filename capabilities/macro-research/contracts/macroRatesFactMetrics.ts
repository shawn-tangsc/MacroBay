/**
 * 美债利率日频读数在分析快照里的 metric 键（C6 从产品 `macroRatesFactProjection` 归位）。
 * 键与读数本身由产品分析投影写入；能力包渲染与内容投影只读这份常量。
 */
export const MACRO_RATES_FACT_METRICS = Object.freeze({
  us10y: 'us-10y-yield',
  realRate: 'us-10y-real-yield',
  us2y: 'us-2y-yield',
  breakevenInflation: 'us-10y-breakeven-inflation',
  /**
   * The daily panel's own extra: the 10-year minus the 2-year, in basis points.
   */
  termSpread10y2y: 'us-10y-2y-term-spread'
} as const)
