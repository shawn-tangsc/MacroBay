import { describe, expect, it } from 'vitest'

import {
  normalizeXBloggerHandle,
  normalizeXBloggerWhitelistAccounts,
  resolveXBloggerWhitelist,
  xBloggerWhitelistDefaultsFromConfig,
  XBloggerWhitelistError
} from './xBloggerWhitelist'

const DEFAULT = [
  { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', description: 'CryptoQuant 创始人兼 CEO', tier: 'kol' },
  { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', tier: 'kol' }
]

describe('X 博主白名单契约：handle/账号规范化与校验', () => {
  it('handle：去空白、去一个前导 @、大小写保留、格式校验', () => {
    expect(normalizeXBloggerHandle('  @EmberCN ')).toBe('EmberCN')
    expect(normalizeXBloggerHandle('abc_123')).toBe('abc_123')
    expect(normalizeXBloggerHandle('@@abc')).toBeUndefined()
    expect(normalizeXBloggerHandle('a b')).toBeUndefined()
    expect(normalizeXBloggerHandle('中文')).toBeUndefined()
    expect(normalizeXBloggerHandle('a'.repeat(16))).toBeUndefined()
    expect(normalizeXBloggerHandle('')).toBeUndefined()
    expect(normalizeXBloggerHandle(123)).toBeUndefined()
  })

  it('整份保存校验：至少 1 条、无条数上限；重复 handle（忽略大小写/@）与重复 restId 拒绝；缺 restId 为 unresolved-account', () => {
    const valid = normalizeXBloggerWhitelistAccounts([
      { restId: '1', handle: '@EmberCN', label: ' Ember ', description: ' 链上数据分析博主 ' },
      { restId: '2', handle: 'ki_young_ju' }
    ])
    expect(valid).toEqual([
      { restId: '1', handle: 'EmberCN', label: 'Ember', description: '链上数据分析博主', tier: 'kol' },
      { restId: '2', handle: 'ki_young_ju', tier: 'kol' }
    ])
    // 超过 20 条照常通过（不再有名单上限）。
    expect(normalizeXBloggerWhitelistAccounts(
      Array.from({ length: 28 }, (_, index) => ({ restId: String(index + 1), handle: `u${index}` }))
    )).toHaveLength(28)
    const expectCode = (input: unknown, code: string): void => {
      try {
        normalizeXBloggerWhitelistAccounts(input)
        throw new Error('expected throw')
      } catch (error) {
        expect(error).toBeInstanceOf(XBloggerWhitelistError)
        expect((error as XBloggerWhitelistError).code).toBe(code)
      }
    }
    expectCode([], 'too-few')
    expectCode([{ restId: '1', handle: 'Dup' }, { restId: '2', handle: '@dup' }], 'duplicate-handle')
    expectCode([{ restId: '1', handle: 'a' }, { restId: '1', handle: 'b' }], 'duplicate-rest-id')
    expectCode([{ restId: '1', handle: 'a' }, { handle: 'b' }], 'unresolved-account')
    expectCode([{ restId: 'abc', handle: 'a' }], 'invalid-rest-id')
    expectCode([{ restId: '1', handle: 'bad name' }], 'invalid-handle')
    expectCode([{ restId: '1', handle: 'a', label: 'x'.repeat(81) }], 'invalid-label')
    expectCode([{ restId: '1', handle: 'a', description: 'x'.repeat(161) }], 'invalid-description')
    expectCode([{ restId: '1', handle: 'a', description: 123 }], 'invalid-description')
    expectCode('not-array', 'invalid-shape')
  })

  it('默认名单来自 entries 配置：合法条目保留，缺 handle/坏 restId 跳过', () => {
    expect(xBloggerWhitelistDefaultsFromConfig(DEFAULT)).toEqual([
      { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', description: 'CryptoQuant 创始人兼 CEO', tier: 'kol' },
      { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', tier: 'kol' }
    ])
    expect(xBloggerWhitelistDefaultsFromConfig([
      ...DEFAULT,
      { restId: 'bad', handle: 'x' },
      { restId: '3' },
      { restId: '4', handle: '@ok', label: '' }
    ])).toEqual([
      { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', description: 'CryptoQuant 创始人兼 CEO', tier: 'kol' },
      { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', tier: 'kol' },
      { restId: '4', handle: 'ok', tier: 'kol' }
    ])
  })

  it('有效名单解析：missing → 默认 isDefault=true；ok → 文件（不重种默认）；error → error（不回落默认）；空 ok 按 error', () => {
    const defaults = xBloggerWhitelistDefaultsFromConfig(DEFAULT)
    expect(resolveXBloggerWhitelist({ read: { state: 'missing' }, defaults })).toEqual({
      state: 'ok', accounts: defaults, isDefault: true
    })
    const file = [{ restId: '9', handle: 'file_user', tier: 'kol' as const }]
    expect(resolveXBloggerWhitelist({
      read: { state: 'ok', accounts: file, updatedAt: 't' }, defaults
    })).toEqual({ state: 'ok', accounts: file, isDefault: false, updatedAt: 't' })
    expect(resolveXBloggerWhitelist({
      read: { state: 'error', reason: 'invalid-json' }, defaults
    })).toEqual({ state: 'error', reason: 'invalid-json' })
    expect(resolveXBloggerWhitelist({
      read: { state: 'ok', accounts: [], updatedAt: 't' }, defaults
    })).toEqual({ state: 'error', reason: 'invalid-shape' })
  })
})
