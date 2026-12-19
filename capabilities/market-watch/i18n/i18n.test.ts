import { describe, expect, it } from 'vitest'

import { marketWatchText, resolveMarketWatchText } from './tables'

function keysOf(node: unknown, prefix = ''): string[] {
  if (typeof node === 'string') return [prefix]
  if (Array.isArray(node)) return node.flatMap((item, index) => keysOf(item, `${prefix}.${index}`))
  if (node !== null && typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
      keysOf(value, prefix === '' ? key : `${prefix}.${key}`))
  }
  return []
}

describe('market-watch i18n 表', () => {
  it('两语键集相等', () => {
    expect(keysOf(marketWatchText['zh-CN']).sort()).toEqual(keysOf(marketWatchText['en-US']).sort())
  })

  it('按旧 productText 的点分键能取到句子，缺参保留占位', () => {
    expect(resolveMarketWatchText('zh-CN', 'pages.intelligence.portal.dashboard.crossAsset.subtitle')).not.toBe('')
    expect(resolveMarketWatchText('en-US', 'pages.intelligence.portal.dashboard.divergence.title')).not.toBe('')
    expect(resolveMarketWatchText('zh-CN', 'pages.intelligence.portal.dashboard.crossAsset.hintAnalysis'))
      .toContain('{time}')
  })

  it('未知键返回空串，不回退成键名', () => {
    expect(resolveMarketWatchText('zh-CN', 'pages.intelligence.portal.dashboard.crossAsset.nope')).toBe('')
  })
})
