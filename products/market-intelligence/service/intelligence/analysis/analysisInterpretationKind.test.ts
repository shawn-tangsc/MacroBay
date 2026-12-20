import { describe, expect, it } from 'vitest'

import { interpretationKindForGroup as platformInterpretationKindForGroup } from '@platform/ai/analysis-run/run/interpretationKind'

/**
 * 一个事件组的手动/信号解读属于哪条线（2026-12-20 真库事故：fear-greed correction 单
 * 被按 news 评分链跑，标题与 itemId 全空 → score-missing）。
 *
 * 组类型是**板块**（fear-greed 与 news-sentiment 同属 sentiment 板），不是分析线；
 * 信号组归哪条线看写它的模块，不能只看 groupType。
 */
const repository = { listSnapshots: () => [] }

const interpretationKindForGroup = (
  group: Parameters<typeof platformInterpretationKindForGroup>[0],
  repo: typeof repository,
  input?: Parameters<typeof platformInterpretationKindForGroup>[1]
) =>
  platformInterpretationKindForGroup(group, input, {
    newsModuleId: 'news-sentiment',
    newsGroupTypes: ['sentiment'],
    hasTriggerSnapshot: eventGroupId => repo.listSnapshots().some((snapshot: { trigger?: unknown }) => snapshot.trigger !== undefined)
  })

describe('interpretationKindForGroup：模块信号组按模块分线', () => {
  it('fear-greed 的 correction 组是 market 线，不是 news', () => {
    const group = { id: 'mi-eg-fg', groupType: 'sentiment' as const }
    expect(interpretationKindForGroup(group, repository as never, { moduleId: 'fear-greed' })).toBe('market')
  })

  it('news-sentiment 的信号组仍是 news 线', () => {
    const group = { id: 'mi-eg-news', groupType: 'sentiment' as const }
    expect(interpretationKindForGroup(group, repository as never, { moduleId: 'news-sentiment' })).toBe('news')
  })

  it('其它模块（跨资产/capital/funding）都是 market 线', () => {
    for (const moduleId of ['market-state', 'capital', 'etf-flows', 'funding-rate', 'open-interest', 'macro-calendar', 'ust-rates'] as const) {
      const group = { id: `mi-eg-${moduleId}`, groupType: moduleId === 'capital' || moduleId === 'etf-flows' ? 'capital' as const : 'macro' as const }
      expect(interpretationKindForGroup(group, repository as never, { moduleId }), moduleId).toBe('market')
    }
  })

  it('没有模块身份的手动按条解读：sentiment 组仍按旧规则归 news（行为不变）', () => {
    const group = { id: 'mi-eg-manual', groupType: 'sentiment' as const }
    expect(interpretationKindForGroup(group, repository as never)).toBe('news')
  })
})
