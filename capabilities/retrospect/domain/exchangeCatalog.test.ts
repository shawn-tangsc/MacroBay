import { describe, expect, it } from 'vitest'

import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import { exchangeCatalog, listExchanges } from '../sources/exchanges/catalog'
import {
  exchangeCatalogViolations,
  implementedExchanges,
  pendingExchanges,
  resolveWriteTarget
} from './exchangeCatalog'

/**
 * 交易所目录与待接入不可达守卫（技术设计 §3.1）：
 * - 已接入恰为两所；待接入六家只读展示；
 * - 待接入条目没有任何可配置面（定义、凭据字段、能力集、端点）；
 * - 所有写命令的唯一入口 `resolveWriteTarget` 对待接入返回 `exchange-not-implemented`。
 * 判据写成纯函数，并用反向夹具先证明它会红。
 */
const FORBIDDEN_ON_PENDING = [
  'definition', 'credentialFields', 'capabilities', 'permissionProbe',
  'permissionChecks', 'sync', 'rateLimit', 'endpoints'
] as const

describe('retrospect 交易所目录（真实目录）', () => {
  it('已接入恰为 binance、okx，待接入恰为六家候选，按 order 排序', () => {
    expect(implementedExchanges(exchangeCatalog).map((entry) => entry.exchangeId)).toEqual(['binance', 'okx'])
    expect(pendingExchanges(exchangeCatalog).map((entry) => entry.exchangeId))
      .toEqual(['bybit', 'bitget', 'gate', 'htx', 'coinbase', 'kraken'])
    expect(listExchanges().map((entry) => entry.exchangeId)).toEqual(
      [...exchangeCatalog].sort((left, right) => left.order - right.order).map((entry) => entry.exchangeId)
    )
    for (const entry of exchangeCatalog) {
      expect(entry.displayName['zh-CN'].trim().length, entry.exchangeId).toBeGreaterThan(0)
      expect(entry.displayName['en-US'].trim().length, entry.exchangeId).toBeGreaterThan(0)
    }
  })

  it('同契约：两个分类走同一个目录类型与同一个读口，且分类不靠定义缺不缺猜', () => {
    for (const entry of exchangeCatalog) {
      expect(['implemented', 'pending']).toContain(entry.listCategory)
    }
    expect(exchangeCatalogViolations(exchangeCatalog)).toEqual([])
  })

  it('待接入条目没有任何可配置面', () => {
    for (const entry of pendingExchanges(exchangeCatalog)) {
      for (const key of FORBIDDEN_ON_PENDING) {
        expect(Object.prototype.hasOwnProperty.call(entry, key), `${entry.exchangeId} 不该有 ${key}`).toBe(false)
      }
    }
  })

  it('所有写命令的交易所闸门：待接入与未知交易所一律 exchange-not-implemented', () => {
    for (const entry of pendingExchanges(exchangeCatalog)) {
      expect(resolveWriteTarget(exchangeCatalog, entry.exchangeId), entry.exchangeId)
        .toEqual({ ok: false, errorCode: 'exchange-not-implemented' })
    }
    expect(resolveWriteTarget(exchangeCatalog, 'not-a-real-exchange'))
      .toEqual({ ok: false, errorCode: 'exchange-not-implemented' })
    for (const entry of implementedExchanges(exchangeCatalog)) {
      const resolved = resolveWriteTarget(exchangeCatalog, entry.exchangeId)
      expect(resolved.ok).toBe(true)
    }
  })
})

describe('retrospect 交易所目录判据反向跑红', () => {
  const base = (entry: ExchangeCatalogEntry): ExchangeCatalogEntry => entry

  it('待接入条目被塞进定义/凭据字段 → 判据报出来', () => {
    const polluted = [
      base({ exchangeId: 'vendor-a', displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' }, listCategory: 'pending', order: 10 }),
      { ...base({ exchangeId: 'vendor-b', displayName: { 'zh-CN': '乙所', 'en-US': 'Vendor B' }, listCategory: 'pending', order: 20 }),
        definition: { fake: true } }
    ] as unknown as readonly ExchangeCatalogEntry[]
    const violations = exchangeCatalogViolations(polluted)
    expect(violations.some((message) => message.includes('vendor-b') && message.includes('definition'))).toBe(true)

    const withCredentials = [
      { exchangeId: 'vendor-b', displayName: { 'zh-CN': '乙所', 'en-US': 'Vendor B' }, listCategory: 'pending', order: 20,
        credentialFields: [] }
    ] as unknown as readonly ExchangeCatalogEntry[]
    expect(exchangeCatalogViolations(withCredentials).some((message) => message.includes('credentialFields'))).toBe(true)
  })

  it('重复交易所 id 或空展示名 → 判据报出来', () => {
    const duplicated = [
      base({ exchangeId: 'vendor-a', displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' }, listCategory: 'pending', order: 10 }),
      base({ exchangeId: 'vendor-a', displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' }, listCategory: 'pending', order: 20 })
    ]
    expect(exchangeCatalogViolations(duplicated).some((message) => message.includes('vendor-a'))).toBe(true)
    const blank = [
      base({ exchangeId: 'vendor-a', displayName: { 'zh-CN': '', 'en-US': 'Vendor A' }, listCategory: 'pending', order: 10 })
    ]
    expect(exchangeCatalogViolations(blank).length).toBeGreaterThan(0)
  })

  it('重复 order → 判据报出来', () => {
    const duplicatedOrder = [
      base({ exchangeId: 'vendor-a', displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' }, listCategory: 'pending', order: 10 }),
      base({ exchangeId: 'vendor-b', displayName: { 'zh-CN': '乙所', 'en-US': 'Vendor B' }, listCategory: 'pending', order: 10 })
    ]
    expect(exchangeCatalogViolations(duplicatedOrder).some((message) => message.includes('重复 order'))).toBe(true)
  })
})
