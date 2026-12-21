import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { createWorkLogStore } from '@platform/agent-hall'

/**
 * 「不继续」是完成的一种，不是「没跑」（用户 2026-12-11）：
 * 结论两类——A 做成（succeeded）、B 不继续并给理由（refused）。两件都必须进殿列表、
 * 都算今日产出；只有 rule-trigger 的 skipped 才算没跑（不进殿列表）。
 */
function store(): ReturnType<typeof createWorkLogStore> {
  const database = new DatabaseSync(':memory:')
  migrateAnalysisSchema(database, 8)
  return createWorkLogStore(database)
}

const base = {
  actorKey: 'zodiac-snake' as const,
  eventKind: 'work' as const,
  moduleId: 'publish'
  , recordedAt: '2026-12-11T12:00:00.000Z'
  , titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction'
}

describe('refused 与 skipped 的分界', () => {
  it('refused（不继续）留在殿列表、算今日产出；skipped 不进列表、不算产出', () => {
    const log = store()
    log.appendWorkLog({
      ...base, workKey: 'askbot:r1', revision: 1, status: 'refused',
      occurredAt: '2026-12-11T12:00:00.000Z',
      titleParams: { object: '某条新闻' }, payload: { summary: '不继续：素材不足以支撑结论' }
    })
    log.appendWorkLog({
      ...base, actorKey: 'zodiac-monkey', workKey: 'trigger:t1', revision: 1, status: 'skipped',
      eventKind: 'work', occurredAt: '2026-12-11T12:05:00.000Z',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.ruleTrigger',
      triggerRuleId: 'signal.news-sentiment.strong-story', detailRef: { ledgerId: 'l1' }
    })

    const listed = log.list({ limit: 50 })
    expect(listed.items.map((item) => item.status)).toEqual(['refused'])

    const summary = log.statusSummary({ since: '2026-12-11T00:00:00.000Z' })
    expect(summary.find((entry) => entry.actorKey === 'zodiac-snake')?.todayCount).toBe(1)
    // skipped 不是结论：不计产出。
    expect(summary.find((entry) => entry.actorKey === 'zodiac-monkey')?.todayCount).toBe(0)
  })

  it('把 refused 重新当「没跑」滤掉 → 列表为空（红证）', () => {
    const log = store()
    log.appendWorkLog({
      ...base, workKey: 'askbot:r2', revision: 1, status: 'refused',
      occurredAt: '2026-12-11T12:00:00.000Z',
      titleParams: { object: '某条新闻' }, payload: { summary: '不继续：条件不成立' }
    })
    const unfiltered = log.list({ limit: 50, includeUnproductive: true })
    const productive = log.list({ limit: 50 })
    expect(unfiltered.items.length).toBe(1)
    // 只有「确定性过滤」才会把它剪掉；当前口径必须保留。
    expect(productive.items.length).toBe(1)
  })
})
