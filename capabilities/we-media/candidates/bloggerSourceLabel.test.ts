import { describe, expect, it } from 'vitest'

import { xBloggerSourceLabelOf } from './bloggerSourceLabel'
import { bloggerCandidateOf } from './candidateSourceMapping'

describe('§9.54 X 博主帖来源显示串 xBloggerSourceLabelOf', () => {
  it('名字优先 label→displayName→@handle；同名不重复括号；有 description 追加备注；handle 带不带 @', () => {
    expect(xBloggerSourceLabelOf({ label: 'EmberCN', displayName: 'Ember', handle: '@EmberCN', description: '链上数据分析博主' }))
      .toBe('EmberCN · 链上数据分析博主')
    expect(xBloggerSourceLabelOf({ label: 'CZ', handle: 'cz_binance', description: '币安创始人' }))
      .toBe('CZ（@cz_binance）· 币安创始人')
    expect(xBloggerSourceLabelOf({ displayName: 'Michael Saylor', handle: 'saylor' }))
      .toBe('Michael Saylor（@saylor）')
    expect(xBloggerSourceLabelOf({ handle: 'EmberCN' })).toBe('@EmberCN')
    expect(xBloggerSourceLabelOf({ handle: '@EmberCN', description: '链上数据分析博主' }))
      .toBe('@EmberCN · 链上数据分析博主')
    expect(xBloggerSourceLabelOf({ label: 'Vitalik', handle: 'vitalikbuterin', description: '  以太坊联合创始人  ' }))
      .toBe('Vitalik（@vitalikbuterin）· 以太坊联合创始人')
  })

  it('同名忽略大小写与 @；无 handle 只名字；空/空白省略不出现空括号或孤立 ·', () => {
    expect(xBloggerSourceLabelOf({ label: 'embercn', handle: 'EmberCN' })).toBe('embercn')
    expect(xBloggerSourceLabelOf({ label: '@EmberCN', handle: 'EmberCN', description: '  链上  ' })).toBe('@EmberCN · 链上')
    expect(xBloggerSourceLabelOf({ label: 'Michael Saylor', description: 'Strategy 创始人' })).toBe('Michael Saylor · Strategy 创始人')
    expect(xBloggerSourceLabelOf({ label: '  ', displayName: ' ', handle: '  ', description: '  ' })).toBe('')
    expect(xBloggerSourceLabelOf({ label: '', displayName: 'D', handle: undefined, description: '' })).toBe('D')
    expect(xBloggerSourceLabelOf({ label: '', displayName: '', handle: 'solo', description: '   ' })).toBe('@solo')
  })
})

describe('§9.54 bloggerCandidateOf 用同一函数生成 sourceLabel，非 X 不变', () => {
  const base = {
    id: '2136990781051449851', handle: 'EmberCN', displayName: 'Ember', label: 'EmberCN',
    description: '链上数据分析博主', postedAt: '2026-12-27T01:01:20Z', url: 'https://x.com/EmberCN/status/2136990781051449851',
    text: '观点正文', textState: 'available' as const
  }
  it('新候选 sourceLabel=名字·备注；title 仍 @handle 的博主帖（观点）；sourceRef 不变', () => {
    const mapped = bloggerCandidateOf(base)
    expect(mapped).toMatchObject({
      pool: 'view', sourceKind: 'external', sourceRef: 'x-post:2136990781051449851',
      sourceLabel: 'EmberCN · 链上数据分析博主', title: '@EmberCN 的博主帖（观点）', idempotencyKey: 'x-post:2136990781051449851'
    })
    expect(bloggerCandidateOf({ ...base, label: 'CZ', handle: 'cz_binance', displayName: undefined, description: '币安创始人' }))
      .toMatchObject({ sourceLabel: 'CZ（@cz_binance）· 币安创始人' })
  })

  it('旧 feed 无 label/description 仍合法，回退 displayName 或 @handle', () => {
    const old = { ...base, label: undefined, description: undefined, displayName: undefined }
    expect(bloggerCandidateOf(old)).toMatchObject({ sourceLabel: '@EmberCN' })
    const withDisplay = { ...base, label: undefined, description: undefined, displayName: 'Michael Saylor', handle: 'saylor' }
    expect(bloggerCandidateOf(withDisplay)).toMatchObject({ sourceLabel: 'Michael Saylor（@saylor）' })
  })
})
