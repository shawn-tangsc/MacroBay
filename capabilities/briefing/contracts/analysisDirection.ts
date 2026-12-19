/**
 * 分析结论的方向词（五值闭集）。日报文档与结论合成读它；字面集与产品分析契约逐值一致。
 * 能力包不许 import 产品，所以这里只保留日报需要的那一个联合类型。
 */
export type AnalysisConclusionDirection = 'bullish' | 'bearish' | 'range' | 'undecided' | 'mixed'
