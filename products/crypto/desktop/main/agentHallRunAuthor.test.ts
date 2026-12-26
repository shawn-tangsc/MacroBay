import { describe, expect, it } from 'vitest'

import type { AnalysisRunFacts } from '@platform/ai/analysis-run/store/workLogRunFacts'

import { analysisRunAuthorOfFacts } from './agentHallRunAuthor'

function facts(overrides: Readonly<Partial<AnalysisRunFacts>> = {}): AnalysisRunFacts {
  return {
    id: 'run-1',
    triggerKey: 'signal.news-sentiment.strong-story',
    moduleId: 'news-sentiment',
    analysisKind: 'news',
    assignedAuthorAgentId: 'zodiac-monkey-news-a',
    startedAt: null,
    queuedAt: '2026-12-26T02:00:00.000Z',
    ...overrides
  }
}

describe('分析运行实际作者解析（#95）', () => {
  it('新新闻 run 绑定白尾/朱尾/青尾/墨尾：返回该作者与其 aiAction 标题键', () => {
    const expected: Record<string, string> = {
      'zodiac-monkey-news-a': 'pages.intelligence.portal.dashboard.workLog.title.monkeyNewsA.aiAction',
      'zodiac-monkey-news-b': 'pages.intelligence.portal.dashboard.workLog.title.monkeyNewsB.aiAction',
      'zodiac-monkey-fetch': 'pages.intelligence.portal.dashboard.workLog.title.monkeyFetch.aiAction',
      'zodiac-monkey-digest': 'pages.intelligence.portal.dashboard.workLog.title.monkeyDigest.aiAction'
    }
    for (const [agentId, titleKey] of Object.entries(expected)) {
      expect(analysisRunAuthorOfFacts(facts({ assignedAuthorAgentId: agentId })), agentId).toEqual({
        actorKey: agentId, titleKey
      })
    }
  })

  it('新 run 作者 null/未知：返回 null（显示未知角色，不回落申猴）', () => {
    expect(analysisRunAuthorOfFacts(facts({ assignedAuthorAgentId: null }))).toBeNull()
    expect(analysisRunAuthorOfFacts(facts({ assignedAuthorAgentId: 'nobody' }))).toBeNull()
  })

  it('旧绑定 zodiac-monkey / 旧库无该列：走 #71 兼容申猴', () => {
    expect(analysisRunAuthorOfFacts(facts({ assignedAuthorAgentId: 'zodiac-monkey' }))).toEqual({
      actorKey: 'zodiac-monkey',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction'
    })
    const legacy = facts()
    delete (legacy as { assignedAuthorAgentId?: string | null }).assignedAuthorAgentId
    expect(analysisRunAuthorOfFacts(legacy)).toEqual({
      actorKey: 'zodiac-monkey',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction'
    })
  })

  it('非新闻运行不接管（undefined）；旧新闻行按 module/trigger 识别', () => {
    expect(analysisRunAuthorOfFacts(facts({ analysisKind: 'market', moduleId: 'market-state', triggerKey: 'manual.refresh', assignedAuthorAgentId: 'zodiac-monkey-news-a' }))).toBeUndefined()
    expect(analysisRunAuthorOfFacts(facts({ analysisKind: null, moduleId: 'news-sentiment' }))).toMatchObject({
      actorKey: 'zodiac-monkey-news-a'
    })
  })
})
