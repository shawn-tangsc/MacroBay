import { describe, expect, it, vi } from 'vitest'

import { latestNewsSentimentForFreeze, newsSentimentForAttempt } from './analysisAttemptVerdict'
import type { NewsSentimentRecord } from '../schema/newsSentiment'

/**
 * 冻结取判定的两种入口（2026-12-07 定位）：
 *
 * - **自动**：信号带的账本行有 `changeHash`（＝归并键），按它取这条故事的最新判定；
 * - **手动按条解读**：读者点的这一条**没有账本行**（手动路径不写 trigger ledger）。
 *
 * 12-02 的「按 storyKey 取」只实现了前者：`attemptLedgerId === undefined` 时直接 `return undefined`，
 * 于是手动运行在冻结阶段拿不到判定 → `verdict-missing` → 读者看到「这条新闻的引用建不出来」。
 * 这一组钉住：没有账本行时**必须回落条目级读取器**，而不是返回 undefined。
 */
const verdict = {
  itemId: 'item-1', sourceId: 'binance-square-news', publishedAt: '2026-12-07T02:16:14.000Z', scoredAt: '2026-12-07T02:21:06.000Z',
  polarity: 'bearish', strength: 4, confidence: 80, symbols: ['BTC'], reasonCode: 'r', engine: 'model', caveats: []
} as unknown as NewsSentimentRecord

describe('冻结取判定：没有账本行的手动路径', () => {
  it('falls back to the item-level reader when the manual run has no ledger row', () => {
    const fallback = vi.fn(() => verdict)
    const deps = latestNewsSentimentForFreeze({
      attemptLedgerId: undefined,
      getRow: () => undefined,
      byStoryKey: () => undefined,
      fallback,
      now: () => '2026-12-07T02:33:00.000Z'
    })
    expect(deps.latestNewsSentiment?.('item-1', '2026-12-07T02:33:00.000Z')).toBe(verdict)
    expect(fallback).toHaveBeenCalledWith('item-1', '2026-12-07T02:33:00.000Z')
  })

  it('still prefers the story key when the automatic run carries a ledger row', () => {
    const byStoryKey = vi.fn(() => verdict)
    const fallback = vi.fn(() => verdict)
    const deps = latestNewsSentimentForFreeze({
      attemptLedgerId: 'mi-ledger-1',
      getRow: () => ({ changeHash: 'story:2026-12-07:item-1' }),
      byStoryKey,
      fallback,
      now: () => '2026-12-07T02:33:00.000Z'
    })
    expect(deps.latestNewsSentiment?.('item-1', '2026-12-07T02:33:00.000Z')).toBe(verdict)
    expect(byStoryKey).toHaveBeenCalledWith('story:2026-12-07:item-1', '2026-12-07T02:33:00.000Z')
    expect(fallback).not.toHaveBeenCalled()
  })

  it('uses the item-level reader for an item-keyed ledger row (news without a story key)', () => {
    const byStoryKey = vi.fn(() => verdict)
    const fallback = vi.fn(() => verdict)
    const deps = latestNewsSentimentForFreeze({
      attemptLedgerId: 'mi-ledger-2',
      getRow: () => ({ changeHash: 'item:item-1' }),
      byStoryKey,
      fallback,
      now: () => '2026-12-07T02:33:00.000Z'
    })
    expect(deps.latestNewsSentiment?.('item-1', '2026-12-07T02:33:00.000Z')).toBe(verdict)
    expect(fallback).toHaveBeenCalledWith('item-1', '2026-12-07T02:33:00.000Z')
    expect(byStoryKey).not.toHaveBeenCalled()
  })
})

/**
 * 闸门读的那一份投影：2026-12-16 起不需要 deepRead / 量级，但仍要能按条目级去重键
 * （`item:<itemId>`）找到没有归并键的新闻判定。
 */
describe('模块闸的投影', () => {
  const row = (record: Partial<NewsSentimentRecord>) => newsSentimentForAttempt({
    attemptLedgerId: 'mi-ledger-1',
    at: '2026-12-11T04:45:00.000Z',
    getRow: () => ({ changeHash: 'story:2026-12-11:item-1' }),
    byStoryKey: () => ({ ...verdict, ...record }) as NewsSentimentRecord
  })

  it('projects only the identity/time fields the gate uses; retired content gates are not carried', () => {
    const grade = { score: 20, magnitude: 8,systemic: true, sensitivity: 'high' as const }
    expect(row({ impactGrade: grade, deepRead: 'yes' })).toMatchObject({
      engine: 'model',
      itemId: 'item-1',
      publishedAt: verdict.publishedAt
    })
    expect(row({ impactGrade: grade, deepRead: 'yes' })).not.toHaveProperty('impactGrade')
    expect(row({ impactGrade: grade, deepRead: 'yes' })).not.toHaveProperty('deepRead')
    // 三档已作废：投影不再带 strength。
    expect(row({ strength: 3 })).not.toHaveProperty('strength')
  })

  it('looks up an item-keyed ledger row through the item-level reader', () => {
    const byItemId = vi.fn(() => ({ ...verdict, itemId: 'item-9' }) as NewsSentimentRecord)
    const byStoryKey = vi.fn(() => undefined)
    const projected = newsSentimentForAttempt({
      attemptLedgerId: 'mi-ledger-2',
      at: '2026-12-16T04:45:00.000Z',
      getRow: () => ({ changeHash: 'item:item-9' }),
      byStoryKey,
      byItemId
    })
    expect(byItemId).toHaveBeenCalledWith('item-9', '2026-12-16T04:45:00.000Z')
    expect(byStoryKey).not.toHaveBeenCalled()
    expect(projected).toMatchObject({ itemId: 'item-9', engine: 'model' })
  })
})

describe('retry1 账本行的判定读取（2026-12-25 积压根因）', () => {
  it('strips :retry1 before looking up the story record instead of treating it as part of the story key', () => {
    const byStoryKey = vi.fn(() => verdict)
    const deps = latestNewsSentimentForFreeze({
      attemptLedgerId: 'mi-ledger-retry',
      getRow: () => ({ changeHash: 'story:2026-12-07:item-1:retry1' }),
      byStoryKey,
      fallback: vi.fn(() => verdict),
      now: () => '2026-12-25T02:00:00.000Z'
    })
    expect(deps.latestNewsSentiment?.('item-1', '2026-12-25T02:00:00.000Z')).toBe(verdict)
    expect(byStoryKey).toHaveBeenCalledWith('story:2026-12-07:item-1', '2026-12-25T02:00:00.000Z')
  })

  it('strips :retry1 before looking up an item-keyed retry row', () => {
    const byItemId = vi.fn(() => ({ ...verdict, itemId: 'item-9' }) as NewsSentimentRecord)
    const byStoryKey = vi.fn(() => undefined)
    const projected = newsSentimentForAttempt({
      attemptLedgerId: 'mi-ledger-retry-item',
      at: '2026-12-25T02:00:00.000Z',
      getRow: () => ({ changeHash: 'item:item-9:retry1' }),
      byStoryKey,
      byItemId
    })
    expect(byItemId).toHaveBeenCalledWith('item-9', '2026-12-25T02:00:00.000Z')
    expect(byStoryKey).not.toHaveBeenCalled()
    expect(projected).toMatchObject({ itemId: 'item-9', engine: 'model' })
  })
})
