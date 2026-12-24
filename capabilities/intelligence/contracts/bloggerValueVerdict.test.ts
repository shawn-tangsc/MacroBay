import { describe, expect, it } from 'vitest'

import {
  bloggerPostKeyOf,
  bloggerStatusIdOf,
  bloggerValueGatePolicy,
  contentSigOfText,
  isBloggerPostKeep,
  normalizeBloggerPostText,
  parseBloggerValueVerdict
} from './bloggerValueVerdict'

describe('博主帖信息价值契约', () => {
  it('只认闭集 token：保留→keep、淘汰→drop；带解释/其它词/空串一律形状不符', () => {
    expect(parseBloggerValueVerdict('保留')).toBe('keep')
    expect(parseBloggerValueVerdict('  淘汰\n')).toBe('drop')
    for (const raw of ['保留，因为它是新闻', 'keep', 'drop', '**保留**', '保留。', '']) {
      expect(parseBloggerValueVerdict(raw), raw).toBeUndefined()
    }
  })

  it('contentSig：折叠空白后 sha256，空白差异不改签名、正文变化才改', () => {
    expect(contentSigOfText('hello   world\n\n')).toBe(contentSigOfText(' hello world '))
    expect(contentSigOfText('hello world')).not.toBe(contentSigOfText('hello worlds'))
    expect(contentSigOfText('中文 正文')).toMatch(/^[0-9a-f]{64}$/)
    expect(normalizeBloggerPostText('a\n b\t c')).toBe('a b c')
  })

  it('postKey 为 x-post:<statusId>；已带前缀不重复加；能取回 statusId', () => {
    expect(bloggerPostKeyOf('123')).toBe('x-post:123')
    expect(bloggerPostKeyOf('x-post:123')).toBe('x-post:123')
    expect(bloggerStatusIdOf('x-post:123')).toBe('123')
    expect(bloggerStatusIdOf('hot:fed')).toBeUndefined()
    expect(bloggerStatusIdOf('x-post:')).toBeUndefined()
  })

  it('isBloggerPostKeep：仅 keep 且 contentSig 与当前签名一致才可见', () => {
    const sig = contentSigOfText('正文')
    expect(isBloggerPostKeep({ verdict: 'keep', contentSig: sig, currentSig: sig })).toBe(true)
    expect(isBloggerPostKeep({ verdict: 'drop', contentSig: sig, currentSig: sig })).toBe(false)
    expect(isBloggerPostKeep({ verdict: undefined, contentSig: sig, currentSig: sig })).toBe(false)
    expect(isBloggerPostKeep({ verdict: 'keep', contentSig: sig, currentSig: contentSigOfText('改过的正文') })).toBe(false)
    expect(isBloggerPostKeep({ verdict: 'keep', contentSig: undefined, currentSig: sig })).toBe(false)
  })

  it('预算常量与设计 §3.1 一致', () => {
    expect(bloggerValueGatePolicy.maxPostsPerRun).toBe(30)
    expect(bloggerValueGatePolicy.modelTimeoutMs).toBe(90_000)
    expect(bloggerValueGatePolicy.maxAttempts).toBe(3)
    expect(bloggerValueGatePolicy.retryBackoffMs).toEqual([5 * 60_000, 15 * 60_000])
    expect(bloggerValueGatePolicy.consecutiveFailureStop).toBe(3)
    expect(bloggerValueGatePolicy.rawSourceId).toBe('x-bloggers')
  })
})
