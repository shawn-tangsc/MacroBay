import { describe, expect, it } from 'vitest'

import { createNewsAnalysisBaselineStore } from './newsAnalysisBaselineStore'

/**
 * 冷启动基线：**读者什么时候打开自动分析**（用户 2026-11-27 定）。
 *
 * 三条判据：没打开过就没有基线（不是空串、不是「现在」）；首次初始化写一次；之后**不许改写**
 * ——基线一改，窗口里已经判过的旧闻会被重新放出来，同一件事再跑一遍。
 */
describe('newsAnalysisBaselineStore', () => {
  it('has no baseline before anyone switches it on', () => {
    const store = createNewsAnalysisBaselineStore(':memory:')
    expect(store.read()).toBeUndefined()
    store.close()
  })

  it('writes the baseline once and reads it back', () => {
    const store = createNewsAnalysisBaselineStore(':memory:')
    expect(store.init('2026-11-27T00:00:00.000Z')).toBe('2026-11-27T00:00:00.000Z')
    expect(store.read()).toBe('2026-11-27T00:00:00.000Z')
    store.close()
  })

  it('never moves the baseline forward: a later init keeps the first instant', () => {
    const store = createNewsAnalysisBaselineStore(':memory:')
    store.init('2026-11-27T00:00:00.000Z')
    // 第二次扫描想把它挪到更晚的时刻——不许。基线是「什么时候打开的」这一条事实。
    expect(store.init('2026-11-28T09:00:00.000Z')).toBe('2026-11-27T00:00:00.000Z')
    expect(store.read()).toBe('2026-11-27T00:00:00.000Z')
    store.close()
  })

  it('keeps its own file, apart from the push ledger', async () => {
    // 推送与自动分析是两件独立决定：借推送那张表决定分析，关掉推送就会让分析静默停摆。
    const { newsAnalysisBaselinePolicy } = await import('./newsAnalysisBaselineStore')
    // 推送账本已随评分侧推送链退役（2026-12-13）。这条仍钉住「不复用」：分析基线不得落在
    // 那张已退役表的文件名上——将来谁把推送账本加回来并共用同一文件，这里先红。
    expect(newsAnalysisBaselinePolicy.fileName).not.toBe('intelligence-news-push-ledger.sqlite')
  })
})