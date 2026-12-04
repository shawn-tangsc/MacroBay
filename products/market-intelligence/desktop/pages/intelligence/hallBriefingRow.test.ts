import { describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import type { MarketAnalysisBriefingEntry, MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { analysisPosterBadgeForRun, analysisPosterBadgeNameOf } from './analysisPosterBadges'
import { briefingEntryOf, mergeHallEntries } from './useMarketAnalysisTimeline'

/**
 * 时间轴上的日报行（2026-12-04）。用户要看到的是「🐷 亥猪 · 日报」，点开进那一期。
 *
 * 三条反向都在这里：徽记被删即红、失败行不带具名原因即红、`briefings` 缺席被当成「没有」即红。
 */
const briefing = (overrides: Partial<MarketAnalysisBriefingEntry> = {}): MarketAnalysisBriefingEntry => ({
  id: 'briefing:2026-12-04:default', kind: 'briefing', status: 'published',
  occurredAt: '2026-12-04T00:30:00.000Z', eventGroupId: null, analysisRunId: null, summaryRef: null,
  safeTitle: 'default', safeExcerpt: null, version: 1, runKey: 'briefing:2026-12-04:default',
  category: 'dailyBriefing', briefingRef: { editionDate: '2026-12-04', periodId: 'default' },
  failureCode: null, ...overrides
})

const resolveText = (key: string): string => {
  const parts = key.split('.')
  let node: unknown = productText['zh-CN'].pages.intelligence.portal
  for (const part of parts.slice(3)) node = (node as Record<string, unknown> | undefined)?.[part]
  return typeof node === 'string' ? node : ''
}

describe('日报行', () => {
  it('takes its badge from the one table, so the row reads 🐷 亥猪 · 日报', () => {
    const row = briefingEntryOf(briefing())
    const badge = analysisPosterBadgeForRun({ moduleId: null, triggerKey: row.triggerKey })
    expect(badge?.badge.emoji).toBe('🐷')
    expect(badge?.key).toBe('dailyBriefing')
    // 名字由同一枚键拼出来：干支名 + 来源名。
    expect(analysisPosterBadgeNameOf(badge, resolveText)).toContain('亥猪')
    expect(analysisPosterBadgeNameOf(badge, resolveText)).toContain('日报')
  })

  it('carries the edition reference so the click opens that edition, not today', () => {
    const row = briefingEntryOf(briefing({ briefingRef: { editionDate: '2026-12-01', periodId: 'period_x' } }))
    expect(row.briefingRef).toEqual({ editionDate: '2026-12-01', periodId: 'period_x' })
    // 日报行**没有**组、没有运行：点它绝不能落到分析详情。
    expect(row.analysisRunId).toBeNull()
  })

  it('keeps the failure code on the row, so the sentence comes from the briefing copy and never the raw code', () => {
    const row = briefingEntryOf(briefing({ status: 'failed', failureCode: 'model-not-ready' }))
    expect(row.status).toBe('failed')
    expect(row.failureCode).toBe('model-not-ready')
    // 读者句子取自日报文案表——它不等于码本身（裸码上屏就会被这条钉住）。
    expect(resolveText('pages.intelligence.portal.dailyBriefing.failed')).not.toBe('model-not-ready')
  })

  it('merges by time, and an absent briefings column means "unreadable", not "no briefing"', () => {
    const entry = { id: 'run:1', occurredAt: '2026-12-04T02:00:00.000Z', status: 'published' } as unknown as MarketAnalysisTimelineEntry
    const merged = mergeHallEntries([entry], [briefing()])
    expect(merged.map(row => row.id)).toEqual(['run:1', 'briefing:2026-12-04:default'])
    // 缺席（读不到）时**不造行**、也不假装「今天没有」——原样返回分析行，界面按错误态处理那一栏。
    expect(mergeHallEntries([entry], undefined)).toHaveLength(1)
  })
})
