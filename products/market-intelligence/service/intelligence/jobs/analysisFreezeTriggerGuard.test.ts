import { describe, expect, it } from 'vitest'

import { acceptsNewsTriggerPointer } from './analysisFreezeTriggerGuard'

/**
 * R39 那道闸的判据（2026-12-02 放宽到「舆情模块信号」）。
 *
 * 背景：解读必须围绕那条新闻，模型得先看到它，所以条目 id 要能从信号一路带进快照。
 * 放宽必须是**精确条件**——别的模块带 itemId 仍被挡，旧队列里没有类别的新闻作业照旧止步。
 */
describe('who may carry a news trigger pointer into the freeze', () => {
  it('lets a manual per-item reading through (it declares analysisKind news)', () => {
    expect(acceptsNewsTriggerPointer({ triggeredItemId: 'item-1', analysisKind: 'news' })).toBe(true)
  })

  it('lets a news-sentiment module signal through', () => {
    expect(acceptsNewsTriggerPointer({ triggeredItemId: 'item-1', analysisKind: 'market', moduleId: 'news-sentiment' })).toBe(true)
  })

  it('still refuses every other module, and the legacy queue rows with no identity', () => {
    expect(acceptsNewsTriggerPointer({ triggeredItemId: 'item-1', analysisKind: 'market', moduleId: 'market-state' })).toBe(false)
    // 旧队列：没有类别、没有模块 —— 仍旧挡住。
    expect(acceptsNewsTriggerPointer({ triggeredItemId: 'item-1' })).toBe(false)
    // 不带指针的载荷与这条闸无关。
    expect(acceptsNewsTriggerPointer({ analysisKind: 'market', moduleId: 'market-state' })).toBe(true)
  })
})
