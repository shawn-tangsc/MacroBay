import type { UsEquitySymbol } from '@capabilities/shared-contracts'

/**
 * 美股个股行情池（产品 2026-12-23 口径，初值 10 只，闭集）。
 *
 * 纯数据登记表：读口校验、限流前的品种检查、5m/1d 历史都只读这一份。
 * 本轮不做用户设置项；增减由产品改这张表并同笔补用例，先核额度。池上限 10。
 * 池外品种回 `symbol-not-in-pool`，不是「这个源不支持」也不是「没有数据」。
 */
export type UsEquityKind = 'equity' | 'etf'

export type UsEquityInstrument = Readonly<{
  symbol: UsEquitySymbol
  exchange: 'Nasdaq' | 'NYSE Arca'
  kind: UsEquityKind
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
}>

export const usEquityUniverse: readonly UsEquityInstrument[] = Object.freeze([
  Object.freeze({ symbol: 'AAPL', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '苹果', 'en-US': 'Apple' }) }),
  Object.freeze({ symbol: 'MSFT', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '微软', 'en-US': 'Microsoft' }) }),
  Object.freeze({ symbol: 'NVDA', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '英伟达', 'en-US': 'NVIDIA' }) }),
  Object.freeze({ symbol: 'GOOGL', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '谷歌', 'en-US': 'Alphabet' }) }),
  Object.freeze({ symbol: 'AMZN', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '亚马逊', 'en-US': 'Amazon' }) }),
  Object.freeze({ symbol: 'META', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': 'Meta', 'en-US': 'Meta' }) }),
  Object.freeze({ symbol: 'TSLA', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '特斯拉', 'en-US': 'Tesla' }) }),
  Object.freeze({ symbol: 'AVGO', exchange: 'Nasdaq', kind: 'equity', name: Object.freeze({ 'zh-CN': '博通', 'en-US': 'Broadcom' }) }),
  Object.freeze({ symbol: 'QQQ', exchange: 'Nasdaq', kind: 'etf', name: Object.freeze({ 'zh-CN': '纳指100 ETF', 'en-US': 'Invesco QQQ Trust' }) }),
  Object.freeze({ symbol: 'SPY', exchange: 'NYSE Arca', kind: 'etf', name: Object.freeze({ 'zh-CN': '标普500 ETF', 'en-US': 'SPDR S&P 500 ETF' }) })
])

export const usEquitySymbols: readonly UsEquitySymbol[] = Object.freeze(
  usEquityUniverse.map((instrument) => instrument.symbol)
)

export function usEquityInstrumentOf(symbol: string): UsEquityInstrument | undefined {
  return usEquityUniverse.find((instrument) => instrument.symbol === symbol)
}

export function isUsEquitySymbol(symbol: string): symbol is UsEquitySymbol {
  return usEquityInstrumentOf(symbol) !== undefined
}
