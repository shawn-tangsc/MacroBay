/**
 * 交易所目录数据注册表（技术设计 §3.1）：一张目录、两个分类，只读、不落用户数据。
 *
 * 两所名称只出现在这里；通用代码（contracts/ domain/ application/ ui/）不写死交易所名。
 * 待接入清单只有展示元数据（名称 + 「待接入」），没有凭据字段、能力集、探针或端点。
 */
import type { ExchangeCatalogEntry } from '../../contracts/exchangeCatalog'
import { binanceExchangeDefinition } from './binance'
import { okxExchangeDefinition } from './okx'

export const exchangeCatalog: readonly ExchangeCatalogEntry[] = Object.freeze([
  Object.freeze({
    exchangeId: 'binance',
    displayName: Object.freeze({ 'zh-CN': '币安', 'en-US': 'Binance' }),
    listCategory: 'implemented' as const,
    order: 10,
    definition: binanceExchangeDefinition
  }),
  Object.freeze({
    exchangeId: 'okx',
    displayName: Object.freeze({ 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }),
    listCategory: 'implemented' as const,
    order: 20,
    definition: okxExchangeDefinition
  }),
  Object.freeze({
    exchangeId: 'bybit',
    displayName: Object.freeze({ 'zh-CN': 'Bybit', 'en-US': 'Bybit' }),
    listCategory: 'pending' as const,
    order: 110
  }),
  Object.freeze({
    exchangeId: 'bitget',
    displayName: Object.freeze({ 'zh-CN': 'Bitget', 'en-US': 'Bitget' }),
    listCategory: 'pending' as const,
    order: 120
  }),
  Object.freeze({
    exchangeId: 'gate',
    displayName: Object.freeze({ 'zh-CN': 'Gate', 'en-US': 'Gate' }),
    listCategory: 'pending' as const,
    order: 130
  }),
  Object.freeze({
    exchangeId: 'htx',
    displayName: Object.freeze({ 'zh-CN': 'HTX', 'en-US': 'HTX' }),
    listCategory: 'pending' as const,
    order: 140
  }),
  Object.freeze({
    exchangeId: 'coinbase',
    displayName: Object.freeze({ 'zh-CN': 'Coinbase', 'en-US': 'Coinbase' }),
    listCategory: 'pending' as const,
    order: 150
  }),
  Object.freeze({
    exchangeId: 'kraken',
    displayName: Object.freeze({ 'zh-CN': 'Kraken', 'en-US': 'Kraken' }),
    listCategory: 'pending' as const,
    order: 160
  })
])

/** 目录唯一读口：按展示顺序返回全部条目（两个分类同契约）。 */
export function listExchanges(): readonly ExchangeCatalogEntry[] {
  return Object.freeze([...exchangeCatalog].sort((left, right) =>
    left.order - right.order || left.exchangeId.localeCompare(right.exchangeId)))
}
