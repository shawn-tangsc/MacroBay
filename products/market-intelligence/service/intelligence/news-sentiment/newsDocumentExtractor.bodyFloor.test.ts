import { describe, expect, it } from 'vitest'

import { isNewsBodyUsable, NEWS_BODY_MIN_CHARS, NEWS_BODY_USABLE_MIN_CHARS } from './newsDocumentExtractor'

/**
 * 正文阈值（2026-12-09 用户/Chief）：`NEWS_BODY_MIN_CHARS` 200 → 80，且 `too-short` 不再等于「没有正文」。
 *
 * 真实回归样本：`item-binance-square-news:396929269661474` 抓到 171 字正文，被判 `too-short`，
 * 于是解读只能写「仅据标题」。全库这样的有 1080 条，985 条是 100–200 字的正常短简报。
 */
describe('正文可用性判据', () => {
  it('treats the 171-character brief as a usable body', () => {
    const real = { state: 'too-short', bodyText: 'x'.repeat(171), bodyChars: 171 }
    expect(isNewsBodyUsable(real)).toBe(true)
  })

  it('keeps a body under 50 characters unusable — one phrase is not an article', () => {
    const tiny = { state: 'too-short', bodyText: 'x'.repeat(NEWS_BODY_USABLE_MIN_CHARS - 1), bodyChars: NEWS_BODY_USABLE_MIN_CHARS - 1 }
    expect(isNewsBodyUsable(tiny)).toBe(false)
  })

  it('keeps a failed fetch unusable even when a stale body is still around', () => {
    expect(isNewsBodyUsable({ state: 'failed', bodyText: 'x'.repeat(400), bodyChars: 400 })).toBe(false)
    expect(isNewsBodyUsable({ state: 'available' })).toBe(false)
    expect(isNewsBodyUsable(undefined)).toBe(false)
  })

  it('reads old rows by the new rule: a stored too-short row that has text is usable', () => {
    // 旧库不重判、不迁移；读侧按新语义——正文在就算在。
    expect(isNewsBodyUsable({ state: 'too-short', bodyText: 'x'.repeat(120), bodyChars: 120 })).toBe(true)
    expect(isNewsBodyUsable({ state: 'available', bodyText: 'x'.repeat(40), bodyChars: 40 })).toBe(true)
  })

  it('pins the threshold pair so a silent bump back to 200 is red', () => {
    expect(NEWS_BODY_MIN_CHARS).toBe(80)
    expect(NEWS_BODY_USABLE_MIN_CHARS).toBe(50)
  })
})
