/** 方向词闭集：题面、解析、记录与读侧共用同一张表（语言无关的方向 key 见 analysisOutput）。 */
export const ANALYSIS_DIRECTION_TERMS = ['偏多', '偏空', '震荡', '暂不判断', '信号冲突'] as const
export type AnalysisDirectionTerm = (typeof ANALYSIS_DIRECTION_TERMS)[number]

/** 方向词 → 语言无关的方向 key（与 `AnalysisConclusionDirection` 同一套五个 key）。 */
export const ANALYSIS_DIRECTION_KEY_OF_TERM: Readonly<
  Record<AnalysisDirectionTerm, 'bullish' | 'bearish' | 'range' | 'undecided' | 'mixed'>
> = Object.freeze({
  偏多: 'bullish',
  偏空: 'bearish',
  震荡: 'range',
  暂不判断: 'undecided',
  信号冲突: 'mixed'
})
