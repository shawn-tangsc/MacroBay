import { describe, expect, it, vi } from 'vitest'

import { createDailyBriefingListedNewsQuery } from '@capabilities/briefing'
import type { DailyBriefingLocale, DailyBriefingStoredEdition } from '@capabilities/briefing'

const NOW = '2026-12-25T00:00:00.000Z'

const edition = (
  date: string,
  locale: DailyBriefingLocale,
  periodId: string,
  itemIds: readonly string[],
  documentExtras: Readonly<Record<string, unknown>> = {}
): DailyBriefingStoredEdition => Object.freeze({
  date,
  periodId,
  locale,
  generatedAt: `${date}T00:00:00.000Z`,
  windowStart: `${date}T00:00:00.000Z`,
  windowEnd: `${date}T00:00:00.000Z`,
  document: {
    edition: { date, periodId, locale },
    news: {
      items: itemIds.map((itemId) => ({ itemId })),
      macro: [{ itemId: 'macro-not-counted' }],
    },
    next: { candidates: [{ itemId: 'next-not-counted' }] },
    ...documentExtras,
  } as never
})

const listOf = (rows: Readonly<Partial<Record<DailyBriefingLocale, readonly DailyBriefingStoredEdition[]>>>) =>
  vi.fn(async (_from: string, _to: string, locale: DailyBriefingLocale) => rows[locale] ?? [])

describe('createDailyBriefingListedNewsQuery', () => {
  it('available：当日各期/各语言的 news.items[].itemId 去重并集，只取新闻条目', async () => {
    const list = listOf({
      'zh-CN': [
        edition('2026-12-25', 'zh-CN', 'default', ['n1', 'n2']),
        edition('2026-12-25', 'zh-CN', 'evening', ['n2', 'n3']),
      ],
      'en-US': [
        edition('2026-12-25', 'en-US', 'default', ['n3', 'n4']),
      ],
    })
    const query = createDailyBriefingListedNewsQuery({ list, now: () => NOW })

    const result = await query({ date: '2026-12-25' })

    expect(result.state).toBe('available')
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.date).toBe('2026-12-25')
    expect(result.editionCount).toBe(3)
    expect([...result.itemIds].sort()).toEqual(['n1', 'n2', 'n3', 'n4'])
    expect(result.itemIds).toHaveLength(4)
    expect(result.itemIds).not.toContain('macro-not-counted')
    expect(result.itemIds).not.toContain('next-not-counted')
    expect(result.readAt).toBe(NOW)
    // 按 edition_date 精确匹配：from/to 都等于传入的读者本地日，不做时区换算。
    expect(list).toHaveBeenNthCalledWith(1, '2026-12-25', '2026-12-25', 'zh-CN')
    expect(list).toHaveBeenNthCalledWith(2, '2026-12-25', '2026-12-25', 'en-US')
  })

  it('locale 收窄：只读请求的语言', async () => {
    const list = listOf({
      'zh-CN': [edition('2026-12-25', 'zh-CN', 'default', ['n1'])],
      'en-US': [edition('2026-12-25', 'en-US', 'default', ['n2'])],
    })
    const query = createDailyBriefingListedNewsQuery({ list, now: () => NOW })

    const result = await query({ date: '2026-12-25', locale: 'en-US' })

    expect(result).toEqual({ state: 'available', date: '2026-12-25', editionCount: 1, itemIds: ['n2'], readAt: NOW })
    expect(list).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledWith('2026-12-25', '2026-12-25', 'en-US')
  })

  it('available 且 itemIds 为空：有简报但没有该栏/没有已列新闻', async () => {
    const list = listOf({
      'zh-CN': [edition('2026-12-25', 'zh-CN', 'default', [])],
      'en-US': [],
    })
    const query = createDailyBriefingListedNewsQuery({ list, now: () => NOW })
    await expect(query({ date: '2026-12-25' })).resolves.toEqual({
      state: 'available', date: '2026-12-25', editionCount: 1, itemIds: [], readAt: NOW
    })

    const noNews = edition('2026-12-25', 'zh-CN', 'default', [])
    const stripped = {
      ...noNews,
      document: { edition: { date: '2026-12-25', periodId: 'default', locale: 'zh-CN' } }
    } as unknown as DailyBriefingStoredEdition
    const query2 = createDailyBriefingListedNewsQuery({
      list: listOf({ 'zh-CN': [stripped], 'en-US': [] }), now: () => NOW
    })
    await expect(query2({ date: '2026-12-25' })).resolves.toEqual({
      state: 'available', date: '2026-12-25', editionCount: 1, itemIds: [], readAt: NOW
    })
  })

  it('none：读通且确认当日没有任何简报（未生成/无该日）', async () => {
    const list = listOf({})
    const query = createDailyBriefingListedNewsQuery({ list, now: () => NOW })

    await expect(query({ date: '2026-12-25' })).resolves.toEqual({ state: 'none', date: '2026-12-25', readAt: NOW })
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('unavailable：存储读抛错，不当成 none', async () => {
    const list = vi.fn(async () => { throw new Error('sqlite busy') })
    const query = createDailyBriefingListedNewsQuery({ list, now: () => NOW })

    const result = await query({ date: '2026-12-25' })

    expect(result).toEqual({ state: 'unavailable', date: '2026-12-25', reason: 'read-failed', readAt: NOW })
    expect(result.state).not.toBe('none')
  })

  it('unavailable：结果形状不符（非数组、跨日期、语言对不上）', async () => {
    const nonArray = createDailyBriefingListedNewsQuery({
      list: vi.fn(async () => null as never), now: () => NOW
    })
    await expect(nonArray({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'shape-mismatch', readAt: NOW
    })

    const otherDate = createDailyBriefingListedNewsQuery({
      list: listOf({ 'zh-CN': [edition('2026-12-24', 'zh-CN', 'default', ['n1'])] }), now: () => NOW
    })
    await expect(otherDate({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'shape-mismatch', readAt: NOW
    })

    const otherLocale = createDailyBriefingListedNewsQuery({
      list: listOf({ 'zh-CN': [edition('2026-12-25', 'en-US', 'default', ['n1'])] }), now: () => NOW
    })
    await expect(otherLocale({ date: '2026-12-25' })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'shape-mismatch', readAt: NOW
    })
  })

  it('unavailable：非法日期/语言都是读不到，不去读存储', async () => {
    const list = listOf({})
    const query = createDailyBriefingListedNewsQuery({ list, now: () => NOW })

    await expect(query({ date: '2026/12/25' })).resolves.toEqual({
      state: 'unavailable', date: '2026/12/25', reason: 'invalid-date', readAt: NOW
    })
    await expect(query({ date: '2026-12-25', locale: 'fr-FR' as never })).resolves.toEqual({
      state: 'unavailable', date: '2026-12-25', reason: 'invalid-locale', readAt: NOW
    })
    expect(list).not.toHaveBeenCalled()
  })
})
