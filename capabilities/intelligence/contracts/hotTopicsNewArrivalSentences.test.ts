import { describe, expect, it } from 'vitest'

import {
  hotTopicsNewArrivalTemplates,
  renderSquareHotTopicsNewBatch,
  SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS,
  squareHotTopicsNewBatchKey,
  type SquareHotTopicsNewBatch
} from './hotTopicsNewArrivalSentences'

function batch(items: SquareHotTopicsNewBatch['items'], slugs = ['a', 'b']): SquareHotTopicsNewBatch {
  return {
    batchKey: squareHotTopicsNewBatchKey(slugs),
    capturedAt: '2026-12-24T14:30:00.000Z',
    items
  }
}

describe('hotTopicsNewArrivalSentences（产品终审 §十七）', () => {
  it('renders the final zh copy: title with count, numbered lines with rank/views, internal reason', () => {
    const view = renderSquareHotTopicsNewBatch(batch([
      { rank: 1, tag: '#美联储全票加息25基点', discussingCount: 990412 },
      { rank: 4, tag: '#加密市场回暖', discussingCount: 79373 },
      { rank: 9, tag: '#新人宝典' }
    ], ['a', 'b', 'c']), 'zh-CN')
    expect(view).toEqual({
      title: '🐵 申猴 · 新上榜热点 3 条',
      body: '1. #美联储全票加息25基点（第1 · 浏览 990,412）\n2. #加密市场回暖（第4 · 浏览 79,373）\n3. #新人宝典（第9）',
      reason: '这一轮热点榜有新上榜的话题，推给你看看。'
    })
  })

  it('renders the final en copy with commas and omits views when missing', () => {
    const view = renderSquareHotTopicsNewBatch(batch([
      { rank: 1, tag: '#FedHike', discussingCount: 990412 },
      { rank: 2, tag: '#NoViews' }
    ]), 'en-US')
    expect(view).toEqual({
      title: '🐵 Monkey · 2 new hot topics',
      body: '1. #FedHike (No. 1 · 990,412 views)\n2. #NoViews (No. 2)',
      reason: 'New topics appeared on the hot board this round, so here they are.'
    })
  })

  it('keeps the tag verbatim (with #) and returns undefined when no valid rows remain', () => {
    const view = renderSquareHotTopicsNewBatch(batch([{ rank: 3, tag: '#Tag', discussingCount: 0 }]), 'zh-CN')
    expect(view?.body).toBe('1. #Tag（第3 · 浏览 0）')
    expect(renderSquareHotTopicsNewBatch(batch([]), 'zh-CN')).toBeUndefined()
  })

  it('batchKey is sqhot:<sha256(sorted unique slugs).slice(0,16)> and is order-independent', () => {
    const one = squareHotTopicsNewBatchKey(['slug-b', 'slug-a'])
    expect(one).toMatch(/^sqhot:[0-9a-f]{16}$/)
    expect(squareHotTopicsNewBatchKey(['slug-a', 'slug-b', 'slug-a'])).toBe(one)
    expect(squareHotTopicsNewBatchKey(['slug-a', 'slug-c'])).not.toBe(one)
  })

  it('exposes the 10-item batch max and template literals from one place', () => {
    expect(SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS).toBe(10)
    expect(hotTopicsNewArrivalTemplates['zh-CN'].title).toBe('🐵 申猴 · 新上榜热点 {count} 条')
    expect(hotTopicsNewArrivalTemplates['en-US'].lineWithViews).toBe('{n}. {tag} (No. {rank} · {views} views)')
  })
})
