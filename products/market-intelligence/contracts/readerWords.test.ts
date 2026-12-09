import { describe, expect, it } from 'vitest'

import { readerWordsOf } from './readerWords'

/**
 * 落库前的读者词（用户 2026-12-10）：「这一拍 / 那一拍 / 本拍 / 上一拍」不是读者的话。
 * 只换这四个词，不扩成词表、不删句、不判内容。
 */
describe('读者词替换', () => {
  it('rewrites the real 2026-12-10 passage so no 拍 survives', () => {
    const input = '这一拍里，黄金上涨，美元短端回落；加密的价格收益没有提供，因此只能看黄金和美元这两条。\n\n15 分钟与 2 小时的价格收益这次没有提供，所以 BTC、ETH 和纳指这一拍谁在动、朝哪边动，无法判断。'
    const { text, replaced } = readerWordsOf(input)
    expect(text).not.toContain('拍')
    expect(text).toContain('这一次里，黄金上涨')
    expect(text).toContain('纳指这一次谁在动')
    // 换了几处要能对账。
    expect(replaced).toEqual([{ word: '这一次', count: 2 }])
  })

  it('covers the other three words and leaves everything else alone', () => {
    expect(readerWordsOf('上一拍还在区间外，那一拍已经穿出去了，本拍仍在外面。').text)
      .toBe('上一次还在区间外，那一次已经穿出去了，这次仍在外面。')
  })

  it('is a no-op when there is nothing to rewrite', () => {
    const text = '黄金上涨，美元回落。'
    expect(readerWordsOf(text)).toEqual({ text, replaced: [] })
  })
})
