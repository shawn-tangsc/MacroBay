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

const SCORE = (eventKindLine: string | undefined, s1 = '2') => [
  `S1=${s1} | 测试`, 'S2=2 | 测试', 'S3=1 | 测试', 'S4=1 | 测试', 'S5=2 | 测试',
  'systemic=否', 'sensitivity=中', ...(eventKindLine === undefined ? [] : [eventKindLine])
].join('\n')

const fullPassInvoke = (eventKindLine: string | undefined, relatedReleaseKey?: string) => vi.fn(async (request: { messages: readonly { content: string }[] }) => {
  const question = request.messages.at(-1)!.content
  if (question.includes('权重评分')) return { ok: true as const, text: SCORE(eventKindLine) }
  if (question.includes('突发交接')) return {
    ok: true as const,
    text: [
      'type=corporate-action',
      'subject=NVIDIA',
      'fact=英伟达宣布 CEO 变更。',
      'confirmation=official | 公司官网公告',
      'instruments=NVDA',
      'gaps=无',
      ...(relatedReleaseKey === undefined ? [] : [`relatedReleaseKey=${relatedReleaseKey}`])
    ].join('\n')
  }
  const text = question.includes('发生了什么') ? '英伟达宣布 CEO 变更。'
    : question.includes('影响哪个资产') ? '影响 NVDA，经估值传导。'
      : question.includes('印证') ? '都不沾'
        : question.includes('这个判断就不成立') ? '若公司否认则不成立。'
          : question.includes('经济影响') ? '没有金额。'
            : '短线持仓者'
  return { ok: true as const, text }
})

describe('第一问 eventKind 写回（S4，2026-12-24）', () => {
  it('分数不够停在第一问时也回写分类（分类不是分数）', async () => {
    const recordNewsEventKind = vi.fn()
    const low = ['S1=0 | 无金额', 'S2=0 | 单一项目', 'S3=0 | 一次性', 'S4=0 | 日常', 'S5=0 | 纯背景',
      'systemic=否', 'sensitivity=低', 'eventKind=corporate | 公司人事变动'].join('\n')
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-low', snapshot, language: 'zh-CN',
      invokeText: vi.fn(async () => ({ ok: true as const, text: low })),
      recordNewsEventKind
    })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', calls: 1 })
    expect(recordNewsEventKind).toHaveBeenCalledTimes(1)
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', 'corporate')
  })

  it('第一问判出的类进判读记录、可被素材行读到', async () => {
    const recordNewsEventKind = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke('eventKind=policy | 监管政策变化'),
      recordNewsEventKind
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.magnitude?.eventKind).toBe('policy')
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', 'policy')
  })

  it('模型没答 eventKind 时回写 undefined（不猜类、不拿 other 顶），判读其余照常', async () => {
    const recordNewsEventKind = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-2', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke(undefined),
      recordNewsEventKind
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.magnitude?.eventKind).toBeUndefined()
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', undefined)
  })
})

describe('突发交接接线（A6–A9，2026-12-24）', () => {
  it('候选（corporate）多问一次交接题面（+1 次调用），解析结果交给写侧', async () => {
    const recordNewsHandoff = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-handoff', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke('eventKind=corporate | 公司动作'),
      recordNewsHandoff
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // 判读 7 次 + 突发交接 1 次。
    expect(outcome.calls).toBe(8)
    expect(outcome.body.confirmation).toBe('official')
    expect(recordNewsHandoff).toHaveBeenCalledTimes(1)
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect(handoffInput).toMatchObject({
      itemId: 'item-1',
      eventKind: 'corporate',
      title: 'NVIDIA announces CEO change',
      score: 22,
      answer: {
        type: 'corporate-action',
        subject: 'NVIDIA',
        fact: '英伟达宣布 CEO 变更。',
        confirmation: 'official',
        affectedSymbols: ['NVDA'],
        gaps: []
      }
    })
  })

  it('非候选（listing）不追问模型，只交给写侧记 not-breaking', async () => {
    const recordNewsHandoff = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-non-candidate', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke('eventKind=listing | 上架公告'),
      recordNewsHandoff
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.calls).toBe(7)
    expect(outcome.body.confirmation).toBeUndefined()
    expect(recordNewsHandoff).toHaveBeenCalledTimes(1)
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect(handoffInput.eventKind).toBe('listing')
    expect(handoffInput.answer).toBeUndefined()
  })

  it('没有 eventKind 时不进候选、不调写侧', async () => {
    const recordNewsHandoff = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-no-kind', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke(undefined),
      recordNewsHandoff
    })
    expect(outcome.ok).toBe(true)
    expect(recordNewsHandoff).not.toHaveBeenCalled()
  })

  it('候选查询注入：题面带上丑牛候选，模型选中的 relatedReleaseKey 随 answer 交给写侧', async () => {
    const recordNewsHandoff = vi.fn()
    const seen: string[] = []
    const base = fullPassInvoke('eventKind=corporate | 公司动作', 'us-cpi|2026-12')
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      seen.push(request.messages.at(-1)!.content)
      return base(request)
    })
    const queryMacroReleases = vi.fn(async (_input: { from: string; to: string; asOf: string; locale?: 'zh' | 'en' }) => ({
      state: 'available' as const,
      asOf: '2026-12-09T02:00:00.000Z',
      from: '2026-12-08T01:40:00.000Z',
      to: '2026-12-10T01:40:00.000Z',
      releases: [
        { releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-09T01:30:00.000Z', eligibility: { eligible: true, rule: 'r' } },
        { releaseKey: 'us-ppi|2026-12', title: 'PPI', scheduledAt: '2026-12-09T01:35:00.000Z', eligibility: { eligible: false, rule: 'r' } }
      ]
    }))
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-related', snapshot, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z',
      invokeText, recordNewsHandoff, queryMacroReleases: queryMacroReleases as never
    })
    expect(outcome.ok).toBe(true)
    expect(queryMacroReleases).toHaveBeenCalledTimes(1)
    expect(queryMacroReleases.mock.calls[0]![0]).toMatchObject({ locale: 'zh' })
    const handoffQuestion = seen.find((text) => text.includes('突发交接'))!
    expect(handoffQuestion).toContain('us-cpi|2026-12')
    expect(handoffQuestion).not.toContain('us-ppi|2026-12')
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect((handoffInput.answer as Record<string, unknown>).relatedReleaseKey).toBe('us-cpi|2026-12')
  })

  it('候选外/拿不到候选不挡判读：查询抛错时照常完成，relatedReleaseKey 留空', async () => {
    const recordNewsHandoff = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-related-fail', snapshot, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z',
      invokeText: fullPassInvoke('eventKind=corporate | 公司动作', 'made-up|key'),
      recordNewsHandoff,
      queryMacroReleases: vi.fn(async () => { throw new Error('event-watch-down') }) as never
    })
    expect(outcome.ok).toBe(true)
    const handoffInput = recordNewsHandoff.mock.calls[0]![0] as Record<string, unknown>
    expect((handoffInput.answer as Record<string, unknown>).relatedReleaseKey).toBeUndefined()
  })

describe('关注画像与历史背景注入（r57 P1-2 / P1-3）', () => {
  it('关注画像启用：第一问多一行「关注相关度」，解析写入 body.magnitude.interestRelevance', async () => {
    const base = fullPassInvoke('eventKind=policy | 监管政策变化')
    const seen: string[] = []
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      const question = request.messages.at(-1)!.content
      seen.push(question)
      const result = await base(request)
      if (result.ok && question.includes('权重评分') && question.includes('关注相关度')) {
        return { ok: true as const, text: `${result.text}\n关注相关度=8 | 与 BTC 现货 ETF 相关` }
      }
      return result
    })
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-interest', snapshot, language: 'zh-CN', invokeText,
      readInterestProfile: () => ({ topics: ['BTC 现货 ETF'], threshold: 5, enabled: true, updatedAt: '2026-12-25T00:00:00.000Z' })
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const scoringQuestion = seen.find((text) => text.includes('权重评分'))!
    expect(scoringQuestion).toContain('关注相关度=0..10')
    expect(scoringQuestion).toContain('你关注的方向：BTC 现货 ETF')
    expect(outcome.body.magnitude?.interestRelevance).toBe(8)
  })

  it('无画像/空 topics：题面不含「关注相关度」，body 无 interestRelevance（与现状字节一致）', async () => {
    const seen: string[] = []
    const base = fullPassInvoke('eventKind=policy | 监管政策变化')
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      seen.push(request.messages.at(-1)!.content)
      return base(request)
    })
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-no-interest', snapshot, language: 'zh-CN', invokeText,
      readInterestProfile: () => ({ topics: [], threshold: 5, enabled: false, updatedAt: '' })
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(seen.some((text) => text.includes('关注相关度'))).toBe(false)
    expect(outcome.body.magnitude?.interestRelevance).toBeUndefined()
  })

  it('关注画像读取失败：不丢判读、不应用相关度问题，并记内部日志（不当空画像静默吞掉）', async () => {
    const seen: string[] = []
    const base = fullPassInvoke('eventKind=policy | 监管政策变化')
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      seen.push(request.messages.at(-1)!.content)
      return base(request)
    })
    const logs: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line?: unknown) => { logs.push(String(line)) })
    try {
      const outcome = await runNewsInterpretationRounds({
        runId: 'mi-ar-interest-fail', snapshot, language: 'zh-CN', invokeText,
        readInterestProfile: () => { throw new Error('news-interest-profile-read-failed:invalid-json') }
      })
      expect(outcome.ok).toBe(true)
      const scoringQuestion = seen.find((text) => text.includes('权重评分'))!
      expect(scoringQuestion).not.toContain('关注相关度')
      expect(logs.some((line) => line.includes('MI_NEWS_INTEREST_PROFILE_READ_FAILED'))).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('历史背景：有命中时判读合并题面带「历史背景（只作背景）」，无命中不注；不进读数证据', async () => {
    const seen: string[] = []
    const base = fullPassInvoke('eventKind=policy | 监管政策变化')
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      seen.push(request.messages.at(-1)!.content)
      return base(request)
    })
    const lookup = vi.fn(() => [{
      itemId: 'old-etf', url: 'https://example.com/old', publishedAt: '2026-12-24T10:00:00.000Z',
      title: '历史：比特币现货 ETF 净流入 3 亿美元', summary: '旧背景摘要', score: 2.5
    }])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-history', snapshot, language: 'zh-CN', invokeText, newsHistoryLookup: lookup as never
    })
    expect(outcome.ok).toBe(true)
    expect(lookup).toHaveBeenCalledTimes(1)
    const historyQuestion = seen.find((text) => text.includes('历史背景'))!
    expect(historyQuestion).toContain('历史背景（只作背景；不是本次证据，禁止引用其中的数字或作为读数核对依据）')
    expect(historyQuestion).toContain('历史：比特币现货 ETF 净流入 3 亿美元')
    if (!outcome.ok) return
    // 历史背景不进读数证据/快照引用。
    expect(outcome.body.reading.checks).toHaveLength(0)
  })

  it('历史背景无命中：不注背景区块；检索读不到不影响判读', async () => {
    const seen: string[] = []
    const base = fullPassInvoke('eventKind=policy | 监管政策变化')
    const invokeText = vi.fn(async (request: { messages: readonly { content: string }[] }) => {
      seen.push(request.messages.at(-1)!.content)
      return base(request)
    })
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-no-history', snapshot, language: 'zh-CN', invokeText,
      newsHistoryLookup: (() => { throw new Error('bm25-down') }) as never
    })
    // 注入的 lookup 抛错会由 rounds 直接传播吗？——这里只验证有结果时行为；若抛错则必须不挡判读。
    if (outcome.ok) {
      expect(seen.some((text) => text.includes('历史背景'))).toBe(false)
    } else {
      expect.fail(`history lookup failure must not block judgment: ${outcome.errorCode}`)
    }
  })
})

})
