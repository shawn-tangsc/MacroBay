import { describe, expect, it } from 'vitest'

import { NEWS_BODY_SUCCESS_TARGET, bodySuccessLogLine, summarizeBodySuccess, utcDayKey } from './newsBodySuccessReport'

/**
 * 按源抓取成功率（用户 2026-12-10：目标 ≥95%，未达标要点名哪个源）。
 * 分母是「今天进了库的条目」，分子是「正文可用（含偏短可用）」；没条目不算 0%。
 */
const doc = (itemId: string, extra: Record<string, unknown> = {}) => ({
  itemId, sourceId: 'coindesk-rss', url: 'https://x.test/a', fetchedAt: '2026-12-10T00:00:00.000Z',
  bodyChars: 500, state: 'available', bodyText: 'x'.repeat(500), ...extra
}) as never

describe('按源抓取成功率', () => {
  it('counts usable bodies over all items per source, and reports the rate', () => {
    const report = summarizeBodySuccess({
      date: '2026-12-10',
      items: [
        { itemId: 'a', sourceId: 'coindesk-rss' }, { itemId: 'b', sourceId: 'coindesk-rss' },
        { itemId: 'c', sourceId: 'coindesk-rss' }, { itemId: 'd', sourceId: 'coindesk-rss' }
      ],
      documents: [doc('a'), doc('b'), doc('c', { state: 'failed', bodyChars: 0, bodyText: undefined, failureCode: 'fetch-failed:403' })]
      // d 还没抓过（not-attempted），也算没拿到正文
    })
    const coindesk = report.sources[0]!
    expect(coindesk).toMatchObject({ total: 4, usable: 2, missing: 2 })
    expect(coindesk.rate).toBeCloseTo(0.5)
    expect(coindesk.failureCodes).toMatchObject({ 'fetch-failed:403': 1, 'not-attempted': 1 })
  })

  it('counts a short-but-usable body as usable, like the rest of the chain', () => {
    const report = summarizeBodySuccess({
      date: '2026-12-10',
      items: [{ itemId: 'a', sourceId: 'binance-square-news' }],
      documents: [doc('a', { state: 'too-short', bodyChars: 171 })]
    })
    expect(report.sources[0]).toMatchObject({ total: 1, usable: 1 })
  })

  it('names only the sources below 95%, and says nothing when all pass', () => {
    const items = Array.from({ length: 20 }, (_, index) => ({ itemId: `a${index}`, sourceId: 'ok-rss' }))
      .concat(Array.from({ length: 10 }, (_, index) => ({ itemId: `b${index}`, sourceId: 'leaky-rss' })))
    const documents = [
      ...Array.from({ length: 20 }, (_, index) => doc(`a${index}`)),
      ...Array.from({ length: 5 }, (_, index) => doc(`b${index}`)),
      ...Array.from({ length: 5 }, (_, index) => doc(`b${index + 5}`, { state: 'failed', bodyChars: 0, bodyText: undefined, failureCode: 'empty-body' }))
    ]
    const report = summarizeBodySuccess({ date: '2026-12-10', items, documents })
    expect(NEWS_BODY_SUCCESS_TARGET).toBe(0.95)
    // ok 源 20/20 > 95%，leaky 源 5/10 = 50% → 只点名后者。
    expect(report.belowTarget).toEqual(['leaky-rss'])
    const line = bodySuccessLogLine(report)
    expect(line).toContain('mi.news-sentiment.body-success')
    expect(line).toContain('belowTarget=leaky-rss')
    expect(line).not.toContain('belowTarget=ok-rss')
  })

  it('computes one day key for both the report date and the item timestamps', () => {
    // 跨零点：UTC 23:30 仍归当天，UTC 次日 00:10 归次日——两边用同一个函数，不靠本地时区。
    expect(utcDayKey('2026-12-10T23:30:00.000Z')).toBe('2026-12-10')
    expect(utcDayKey('2026-12-11T00:10:00.000Z')).toBe('2026-12-11')
    expect(utcDayKey(undefined)).toBeUndefined()
    expect(utcDayKey('not-a-time')).toBeUndefined()
  })

  it('does not call a source with no items a 0% source', () => {
    const report = summarizeBodySuccess({ date: '2026-12-10', items: [], documents: [] })
    expect(report.sources).toEqual([])
    expect(report.belowTarget).toEqual([])
    expect(bodySuccessLogLine(report)).toContain('overall=n/a')
  })
})
