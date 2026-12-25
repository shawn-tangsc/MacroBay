import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { runNewsInterpretationRounds } from '@capabilities/intelligence'

const snapshot = {
  id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf: '2026-12-09T02:00:00.000Z',
  dataCutoff: '2026-12-09T02:00:00.000Z', snapshotHash: 'h', profileId: 'p',
  facts: [
    {
      factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1', metric: 'news-sentiment', domain: 'sentiment',
      subject: 'NVDA', subjectLabel: 'NVIDIA announces CEO change', value: 'neutral · strength 4/5｜title｜quote',
      observedAt: '2026-12-09T01:40:00.000Z'
    }
  ],
  evidenceRefs: [{ evidenceRefId: 'news:item-1' }],
  sourceHealth: [], createdAt: '2026-12-09T02:00:00.000Z', policyVersion: 'p',
  trigger: { source: 'intelligence-item', itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
} as unknown as EvidenceSnapshot

function shotOf(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    score: {
      s1: 2, s2: 2, s3: 1, s4: 1, s5: 2,
      systemic: false, sensitivity: 'medium', eventKind: 'corporate'
    },
    facts: '英伟达宣布 CEO 变更。',
    market: '影响 NVDA，经估值传导。',
    readings: [],
    readingsNote: '都不沾——这轮没有可对照的读数。',
    invalidation: '若公司否认则不成立。',
    economicImpact: '没有金额。',
    audience: { cared: '短线持仓者' },
    deepReview: { transfer: false },
    ...overrides
  })
}

function invokeReturning(response: (request: { taskId: string; messages: readonly { role: string; content: string }[] }) => string) {
  const seen: string[] = []
  const fn = vi.fn(async (request: { taskId: string; messages: readonly { role: string; content: string }[] }) => {
    seen.push(request.messages[request.messages.length - 1]!.content)
    return { ok: true as const, text: response(request) }
  })
  return { invokeText: fn as never, invokeTextMock: fn, seen }
}

describe('单次输出的 eventKind 写回（S4）', () => {
  it('分数不够停在门槛前也回写分类（分类不是分数），只 1 次调用', async () => {
    const recordNewsEventKind = vi.fn()
    const low = shotOf({
      score: { s1: 0, s2: 0, s3: 0, s4: 0, s5: 0, eventKind: 'corporate', systemic: false, sensitivity: 'low' },
      facts: '', readings: [], readingsNote: ''
    })
    const h = invokeReturning(() => low)
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-low', snapshot, language: 'zh-CN', invokeText: h.invokeText, recordNewsEventKind
    })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', calls: 1 })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(recordNewsEventKind).toHaveBeenCalledTimes(1)
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', 'corporate')
  })

  it('判出的类进判读记录、可被素材行读到', async () => {
    const recordNewsEventKind = vi.fn()
    const h = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy' } }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, language: 'zh-CN', invokeText: h.invokeText, recordNewsEventKind
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.magnitude?.eventKind).toBe('policy')
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', 'policy')
  })

  it('模型没答 eventKind 时回写 undefined（不猜类、不拿 other 顶），判读其余照常', async () => {
    const recordNewsEventKind = vi.fn()
    const h = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2 } }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-2', snapshot, language: 'zh-CN', invokeText: h.invokeText, recordNewsEventKind
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.magnitude?.eventKind).toBeUndefined()
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', undefined)
  })
})

describe('单次对象里的突发交接接线（A6–A9）', () => {
  it('候选（corporate）同一次对象完成（不增加调用），解析结果交给写侧', async () => {
    const recordNewsHandoff = vi.fn()
    const h = invokeReturning(() => shotOf({
      handoff: {
        type: 'corporate-action', subject: 'NVIDIA', fact: '英伟达宣布 CEO 变更。',
        confirmation: 'official', confirmationBasis: '公司官网公告',
        instruments: ['NVDA'], gaps: ['无']
      }
    }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-handoff', snapshot, language: 'zh-CN',
      invokeText: h.invokeText, recordNewsHandoff
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.calls).toBe(1)
    expect(outcome.body.confirmation).toBe('official')
    expect(recordNewsHandoff).toHaveBeenCalledTimes(1)
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect(handoffInput).toMatchObject({
      itemId: 'item-1', eventKind: 'corporate',
      title: 'NVIDIA announces CEO change', score: 22,
      answer: {
        type: 'corporate-action', subject: 'NVIDIA', fact: '英伟达宣布 CEO 变更。',
        confirmation: 'official', affectedSymbols: ['NVDA'], gaps: []
      }
    })
  })

  it('非候选（listing）不写交接答案，只交给写侧记 not-breaking', async () => {
    const recordNewsHandoff = vi.fn()
    const h = invokeReturning(() => shotOf({
      score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'listing' },
      handoff: { type: 'corporate-action', confirmation: 'official', instruments: ['NVDA'] }
    }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-non-candidate', snapshot, language: 'zh-CN',
      invokeText: h.invokeText, recordNewsHandoff
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.body.confirmation).toBeUndefined()
    expect(recordNewsHandoff).toHaveBeenCalledTimes(1)
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect(handoffInput.eventKind).toBe('listing')
    expect(handoffInput.answer).toBeUndefined()
  })

  it('没有 eventKind 时不进候选、不调写侧', async () => {
    const recordNewsHandoff = vi.fn()
    const h = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2 } }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-no-kind', snapshot, language: 'zh-CN',
      invokeText: h.invokeText, recordNewsHandoff
    })
    expect(outcome.ok).toBe(true)
    expect(recordNewsHandoff).not.toHaveBeenCalled()
  })

  it('候选查询注入：同一题面带上丑牛候选，选中的 relatedReleaseKey 随 answer 交给写侧', async () => {
    const recordNewsHandoff = vi.fn()
    const h = invokeReturning(() => shotOf({
      handoff: {
        type: 'corporate-action', subject: 'NVIDIA', fact: '英伟达宣布 CEO 变更。',
        confirmation: 'official', instruments: ['NVDA'], gaps: ['无'],
        relatedReleaseKey: 'us-cpi|2026-12'
      }
    }))
    const queryMacroReleases = vi.fn(async (_input: { locale?: 'zh' | 'en' }) => ({
      state: 'available' as const,
      asOf: '2026-12-09T02:00:00.000Z',
      releases: [
        { releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-09T01:30:00.000Z', eligibility: { eligible: true, rule: 'r' } },
        { releaseKey: 'us-ppi|2026-12', title: 'PPI', scheduledAt: '2026-12-09T01:35:00.000Z', eligibility: { eligible: false, rule: 'r' } }
      ]
    }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-related', snapshot, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z',
      invokeText: h.invokeText, recordNewsHandoff, queryMacroReleases: queryMacroReleases as never
    })
    expect(outcome.ok).toBe(true)
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(queryMacroReleases).toHaveBeenCalledTimes(1)
    expect(queryMacroReleases.mock.calls[0]![0]).toMatchObject({ locale: 'zh' })
    const prompt = h.seen[0]!
    expect(prompt).toContain('us-cpi|2026-12')
    expect(prompt).not.toContain('us-ppi|2026-12')
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect((handoffInput.answer as Record<string, unknown>).relatedReleaseKey).toBe('us-cpi|2026-12')
  })

  it('候选外/拿不到候选不挡判读：查询抛错时照常完成，relatedReleaseKey 留空', async () => {
    const recordNewsHandoff = vi.fn()
    const h = invokeReturning(() => shotOf({
      handoff: {
        type: 'corporate-action', confirmation: 'official',
        instruments: ['NVDA'], relatedReleaseKey: 'made-up|key'
      }
    }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-related-fail', snapshot, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z',
      invokeText: h.invokeText, recordNewsHandoff,
      queryMacroReleases: vi.fn(async () => { throw new Error('event-watch-down') }) as never
    })
    expect(outcome.ok).toBe(true)
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect((handoffInput.answer as Record<string, unknown>).relatedReleaseKey).toBeUndefined()
  })
})

describe('关注画像与历史背景注入（r57 P1-2 / P1-3，单次题面）', () => {
  it('关注画像启用：题面带关注相关度并写入 body.magnitude.interestRelevance', async () => {
    const h = invokeReturning(() => shotOf({
      score: {
        s1: 2, s2: 2, s3: 1, s4: 1, s5: 2,
        eventKind: 'policy', interestRelevance: 8
      }
    }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-interest', snapshot, language: 'zh-CN', invokeText: h.invokeText,
      readInterestProfile: () => ({ topics: ['BTC 现货 ETF'], threshold: 5, enabled: true, updatedAt: '2026-12-25T00:00:00.000Z' })
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(h.seen[0]).toContain('关注相关度 interestRelevance：0..10 的整数')
    expect(h.seen[0]).toContain('你关注的方向：BTC 现货 ETF')
    expect(outcome.body.magnitude?.interestRelevance).toBe(8)
  })

  it('无画像/空 topics：题面不含关注相关度，body 无 interestRelevance', async () => {
    const h = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy', interestRelevance: 8 } }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-no-interest', snapshot, language: 'zh-CN', invokeText: h.invokeText,
      readInterestProfile: () => ({ topics: [], threshold: 5, enabled: false, updatedAt: '' })
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(h.seen.some(text => text.includes('关注相关度'))).toBe(false)
    expect(outcome.body.magnitude?.interestRelevance).toBeUndefined()
  })

  it('关注画像读取失败：不丢判读、不应用相关度问题，并记内部日志', async () => {
    const h = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy' } }))
    const logs: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { logs.push(String(line)) })
    try {
      const outcome = await runNewsInterpretationRounds({
        runId: 'mi-ar-interest-fail', snapshot, language: 'zh-CN', invokeText: h.invokeText,
        readInterestProfile: () => { throw new Error('news-interest-profile-read-failed:invalid-json') }
      })
      expect(outcome.ok).toBe(true)
      expect(h.seen[0]).not.toContain('关注相关度')
      expect(logs.some(line => line.includes('MI_NEWS_INTEREST_PROFILE_READ_FAILED'))).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('历史背景：有命中进同一题面「历史背景（只作背景）」，无命中不注；查询失败不影响判读', async () => {
    const h = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy' } }))
    await runNewsInterpretationRounds({
      runId: 'mi-ar-hist', snapshot, language: 'zh-CN', invokeText: h.invokeText,
      newsHistoryLookup: (() => [{ itemId: 'old-1', title: '旧报道', publishedAt: '2026-12-08T00:00:00.000Z', score: 1 }]) as never
    })
    expect(h.seen[0]).toContain('历史背景（只作背景')
    const h2 = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy' } }))
    await runNewsInterpretationRounds({
      runId: 'mi-ar-hist-none', snapshot, language: 'zh-CN', invokeText: h2.invokeText,
      newsHistoryLookup: (() => []) as never
    })
    expect(h2.seen[0]).not.toContain('历史背景（只作背景')
    const h3 = invokeReturning(() => shotOf({ score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy' } }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-hist-fail', snapshot, language: 'zh-CN', invokeText: h3.invokeText,
      newsHistoryLookup: (() => { throw new Error('bm25 unavailable') }) as never
    })
    expect(outcome.ok).toBe(true)
    expect(h3.seen[0]).not.toContain('历史背景（只作背景')
  })
})
