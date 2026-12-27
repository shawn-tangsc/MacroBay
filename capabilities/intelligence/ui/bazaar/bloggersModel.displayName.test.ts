import { describe, expect, it } from 'vitest'

import { bloggerDisplayNameOf, bloggerHandleOf } from './bloggersModel'

describe('博主展示名（displayName 优先，空则回退 @handle）', () => {
  it('displayName 非空（trim 后）显示 displayName；空白/缺失回退 @handle，handle 前缀 @ 规范化', () => {
    expect(bloggerDisplayNameOf({ handle: 'EmberCN', displayName: '余烬' })).toBe('余烬')
    expect(bloggerDisplayNameOf({ handle: 'thankUcrypto', displayName: ' allincrypto 熬鹰资本 🇨🇳 ' }))
      .toBe('allincrypto 熬鹰资本 🇨🇳')
    expect(bloggerDisplayNameOf({ handle: 'EmberCN' })).toBe('@EmberCN')
    expect(bloggerDisplayNameOf({ handle: '@EmberCN' })).toBe('@EmberCN')
    expect(bloggerDisplayNameOf({ handle: 'EmberCN', displayName: '   ' })).toBe('@EmberCN')
    expect(bloggerHandleOf('EmberCN')).toBe('@EmberCN')
    expect(bloggerHandleOf('@EmberCN')).toBe('@EmberCN')
  })
})
