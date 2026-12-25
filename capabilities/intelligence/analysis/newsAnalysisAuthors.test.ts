import { describe, expect, it } from 'vitest'

import {
  assignNewsAnalysisAuthor,
  newsAnalysisAuthorOfAgentId,
  newsAnalysisAuthorOfAssignedRun,
  newsAnalysisAuthors,
  newsAnalysisSigningAuthor
} from './newsAnalysisAuthors'

describe('新闻分析作者池（2026-12-25）', () => {
  it('pool has 4 authors (白尾/朱尾 dedicated, 青尾/墨尾 opportunistic); 申猴 not in pool', () => {
    expect(newsAnalysisAuthors.map((row) => row.agentId)).toEqual([
      'zodiac-monkey-news-a', 'zodiac-monkey-news-b', 'zodiac-monkey-fetch', 'zodiac-monkey-digest'
    ])
    expect(newsAnalysisAuthors.every((row) => row.analysisRoleKey === 'news-sentiment')).toBe(true)
    expect(newsAnalysisAuthors.some((row) => row.agentId === 'zodiac-monkey')).toBe(false)
    const white = newsAnalysisAuthorOfAgentId('zodiac-monkey-news-a')!
    expect(white.name).toEqual({ 'zh-CN': '白尾', 'en-US': 'Baiwei' })
    expect(white.roleTitle['zh-CN']).toBe('白尾 · 新闻分析')
    expect(white.roleTitle['en-US']).toBe('Baiwei · News analysis')
    expect(newsAnalysisAuthorOfAgentId('zodiac-monkey')).toBeUndefined()
  })

  it('assign: retry inherits; dedicated priority for equal load; load ascending; opportunistic only when idle', () => {
    expect(assignNewsAnalysisAuthor({ runs: [], retryAuthorAgentId: 'zodiac-monkey-news-b' })).toMatchObject({
      source: 'retry', author: { agentId: 'zodiac-monkey-news-b' }
    })
    expect(assignNewsAnalysisAuthor({ runs: [], mainDutyIdle: () => false })?.author.agentId).toBe('zodiac-monkey-news-a')
    const oneRunning = [{ assignedAuthorAgentId: 'zodiac-monkey-news-a', status: 'running' }]
    expect(assignNewsAnalysisAuthor({ runs: oneRunning, mainDutyIdle: () => false })?.author.agentId).toBe('zodiac-monkey-news-b')
    const bothBusy = [
      { assignedAuthorAgentId: 'zodiac-monkey-news-a', status: 'running' },
      { assignedAuthorAgentId: 'zodiac-monkey-news-b', status: 'queued' }
    ]
    // 两名专职都忙且兼职不空闲：仍按固定顺序选最小 load（A），run 照常入队不丢。
    expect(assignNewsAnalysisAuthor({ runs: bothBusy, mainDutyIdle: () => false })?.author.agentId).toBe('zodiac-monkey-news-a')
    // 青尾空闲且负载更低（0）时被选；主职责忙则只选专职。
    expect(assignNewsAnalysisAuthor({
      runs: bothBusy,
      mainDutyIdle: (agentId) => agentId === 'zodiac-monkey-fetch'
    })?.author.agentId).toBe('zodiac-monkey-fetch')
    expect(assignNewsAnalysisAuthor({ runs: bothBusy })?.author.agentId).toBe('zodiac-monkey-news-a')
    expect(assignNewsAnalysisAuthor({
      runs: bothBusy,
      mainDutyIdle: () => { throw new Error('registry unavailable') }
    })?.author.agentId).toBe('zodiac-monkey-news-a')
  })

  it('run assignment: new runs read bound author fail-closed; old runs without field fall back to monkey signing', () => {
    const assigned = { assignedAuthorAgentId: 'zodiac-monkey-news-a' }
    expect(newsAnalysisAuthorOfAssignedRun(assigned)?.agentId).toBe('zodiac-monkey-news-a')
    expect(newsAnalysisAuthorOfAssignedRun({ assignedAuthorAgentId: null })).toBeUndefined()
    expect(newsAnalysisAuthorOfAssignedRun({ assignedAuthorAgentId: 'zodiac-monkey' })?.agentId).toBe('zodiac-monkey')
    expect(newsAnalysisSigningAuthor(assigned)?.agentId).toBe('zodiac-monkey-news-a')
    expect(newsAnalysisSigningAuthor({})?.agentId).toBe('zodiac-monkey')
    expect(newsAnalysisSigningAuthor({ assignedAuthorAgentId: 'zodiac-monkey' })?.agentId).toBe('zodiac-monkey')
    expect(newsAnalysisSigningAuthor({ assignedAuthorAgentId: 'zodiac-monkey' })?.roleTitle['zh-CN']).toBe('申猴 · 情报黑市')
    expect(newsAnalysisSigningAuthor({ assignedAuthorAgentId: null })).toBeUndefined()
  })
})
