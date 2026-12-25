import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { newsBrevityRules, runNewsInterpretationRounds } from '@capabilities/intelligence'
import { mergeAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'

const analysisModelVocabulary = mergeAnalysisModelVocabulary({
  subject: { BTC: 'BTC' },
  metric: { 'etf-net-flow-usd': 'ETF 净流入', 'funding-rate-percent': '资金费率' }
})

const runRounds = (input: Parameters<typeof runNewsInterpretationRounds>[0]) =>
  runNewsInterpretationRounds({ ...input, vocabulary: input.vocabulary ?? analysisModelVocabulary })

const snapshot = {
  id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf: '2026-12-09T02:00:00.000Z',
  dataCutoff: '2026-12-09T02:00:00.000Z', snapshotHash: 'h', profileId: 'p',
  facts: [
    {
      factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1', metric: 'news-sentiment', domain: 'sentiment',
      subject: 'BTC', subjectLabel: 'Binance moves 248,600 bitcoin', value: 'bearish · strength 4/5｜title｜quote',
      observedAt: '2026-12-09T01:40:00.000Z'
    },
    { factId: 'f1', evidenceRefId: 'ev-1', metric: 'etf-net-flow-usd', domain: 'capital', subject: 'BTC', value: -2.92, unit: 'percent', observedAt: '2026-12-09T00:00:00.000Z' },
    { factId: 'f2', evidenceRefId: 'ev-2', metric: 'funding-rate-percent', domain: 'funding', subject: 'BTC', value: 0.01, unit: 'percent', observedAt: '2026-12-09T01:00:00.000Z' }
  ],
  evidenceRefs: [{ evidenceRefId: 'news:item-1' }, { evidenceRefId: 'ev-1' }, { evidenceRefId: 'ev-2' }],
  sourceHealth: [], createdAt: '2026-12-09T02:00:00.000Z', policyVersion: 'p',
  trigger: { source: 'intelligence-item', itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
} as unknown as EvidenceSnapshot

function shot(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    score: { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, systemic: false, sensitivity: 'medium', eventKind: 'exploit' },
    facts: '币安把约 24.86 万枚比特币转入新钱包，因公钥暴露。',
    market: '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。',
    readings: [
      { letter: 'A', effect: 'supports', reason: '价格没跟着涨，抛压没有兑现' },
      { letter: 'B', effect: 'contradicts', reason: 'ETF 还在净流出' }
    ],
    invalidation: '若 ETF 净流转正，这个判断不成立。',
    economicImpact: '交易所损失约 986 万美元，持币人账面亏损，影响按周。',
    audience: { cared: 'ETH 合约短线客', harmed: '无', benefited: '做市商，价差扩大，接货成本更低' },
    deepReview: { transfer: false },
    ...overrides
  })
}

function harness(response: string | ((request: { taskId: string; messages: readonly { role: string; content: string }[] }) => string)) {
  const requests: Array<{ taskId: string; messages: readonly { role: string; content: string }[] }> = []
  const invokeText = vi.fn(async (request: { taskId: string; messages: readonly { role: string; content: string }[] }) => {
    requests.push(request)
    return { ok: true as const, text: typeof response === 'function' ? response(request) : response }
  })
  return { invokeText: invokeText as never, invokeTextMock: invokeText, requests }
}

describe('单次结构化判读执行器（改写的旧守卫）', () => {
  it('缺标题且缺 itemId：预检具名失败，0 次模型调用', async () => {
    const inputless = { ...snapshot, facts: [], evidenceRefs: [], trigger: undefined } as unknown as EvidenceSnapshot
    const invokeText = vi.fn(async () => ({ ok: true as const, text: shot() }))
    const outcome = await runRounds({ runId: 'mi-ar-noinput', snapshot: inputless, invokeText, language: 'zh-CN' })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-input-missing', detailCode: 'missing-title-and-item-id', calls: 0 })
    expect(invokeText).not.toHaveBeenCalled()
  })

  it('题面带 itemId 与标题回退（subjectLabel 为空时用快照标题段）', async () => {
    const facts = [{ ...snapshot.facts[0]!, subjectLabel: '', value: 'bearish｜Anglo American’s Los Bronces Copper Mine Ordered to Halt Operations for 10 Days After Leaks' }]
    const withTitleInValue = { ...snapshot, facts: [...facts, ...snapshot.facts.slice(1)] } as unknown as EvidenceSnapshot
    const h = harness(shot())
    await runRounds({ runId: 'mi-ar-title', snapshot: withTitleInValue, invokeText: h.invokeText, language: 'zh-CN' })
    const prompt = h.requests[0]!.messages[1]!.content
    expect(prompt).toContain('Anglo American’s Los Bronces Copper Mine')
    expect(prompt).toContain('item-1')
  })

  it('压短三条逐字进 system 题面；用户题面含字段结构、全部任务与读数清单只一次', async () => {
    const h = harness(shot())
    await runRounds({ runId: 'mi-ar-rules', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
    const system = h.requests[0]!.messages[0]!.content
    const user = h.requests[0]!.messages[1]!.content
    for (const rule of newsBrevityRules) expect(system).toContain(rule)
    expect(user).toContain('"score"')
    expect(user.match(/本次可用的盘面读数如下/g)).toHaveLength(1)
    // 一行一条、形如「A. 指标 = 值（MM-DD HH:MM UTC）」
    const lines = user.split('\n').filter(line => /^[A-Z]\. /u.test(line))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).toMatch(/^[A-Z]\. .+ = .+（\d{2}-\d{2} \d{2}:\d{2} UTC）$/u)
  })

  it('读数清单不重复 + 对比基线：有上一期给「上一期/变动」，小百分数不印成 0%', async () => {
    const snapshotWithTwoPeriods = {
      ...snapshot,
      facts: [
        ...(snapshot as unknown as { facts: readonly unknown[] }).facts,
        { factId: 'f0', evidenceRefId: 'ev-0', metric: 'etf-net-flow-usd', domain: 'capital', subject: 'BTC', value: -4.0, unit: 'percent', observedAt: '2026-12-08T00:00:00.000Z' },
        { factId: 'fund-old', evidenceRefId: 'ev-old', metric: 'funding-rate-percent', domain: 'funding', subject: 'BTC', value: 0.002353, unit: 'percent', observedAt: '2026-12-08T08:00:00.000Z' }
      ],
      evidenceRefs: [...(snapshot as unknown as { evidenceRefs: readonly unknown[] }).evidenceRefs, { evidenceRefId: 'ev-0' }, { evidenceRefId: 'ev-old' }]
    } as unknown as EvidenceSnapshot
    const h = harness(shot())
    await runRounds({ runId: 'mi-ar-base', snapshot: snapshotWithTwoPeriods, invokeText: h.invokeText, language: 'zh-CN' })
    const user = h.requests[0]!.messages[1]!.content
    const funding = user.split('\n').find(line => /^[A-Z]\. .*资金费率/u.test(line))!
    expect(funding).toContain('上一期 +0.0024%')
    expect(funding).toContain('变动 +0.0076%')
    expect(funding).not.toContain('= 0%')
    expect(user).not.toContain('这次没有可对比的上一期')
  })

  it('没有上一期：明写「这次没有可对比的上一期」，不拿 0 顶；历史库 lookup 优先于快照同期观测', async () => {
    const h = harness(shot())
    await runRounds({ runId: 'mi-ar-nobase', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
    const user = h.requests[0]!.messages[1]!.content
    expect(user).toContain('这次没有可对比的上一期')
    for (const line of user.split('\n').filter(line => /^[A-Z]\. /u.test(line))) expect(line).not.toContain('上一期')

    const queries: Array<Record<string, unknown>> = []
    const h2 = harness(shot())
    await runRounds({
      runId: 'mi-ar-hist', snapshot, invokeText: h2.invokeText, language: 'zh-CN',
      readingHistory: ((query: Record<string, unknown>) => {
        queries.push(query)
        return query.metric === 'funding-rate-percent'
          ? { value: 0.002353, observedAt: '2026-12-08T08:00:00.000Z', unit: 'percent' }
          : undefined
      }) as never
    })
    expect(queries.find(query => query.metric === 'funding-rate-percent')).toMatchObject({
      subject: 'BTC', before: '2026-12-09T01:00:00.000Z'
    })
    expect(h2.requests[0]!.messages[1]!.content.split('\n').find(line => /^[A-Z]\. .*资金费率/u.test(line)))
      .toContain('上一期 +0.0024%（12-08 08:00 UTC')
  })

  it('受众三小项：缺的那项只缺那项；cared 同时是 audienceText', async () => {
    const h = harness(shot({
      audience: { cared: '「ETH 合约短线客」', harmed: '无', benefited: '做市商，价差扩大，接货成本更低' }
    }))
    const outcome = await runRounds({ runId: 'mi-ar-aud', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.audience).toEqual({
      cared: 'ETH 合约短线客', benefited: '做市商，价差扩大，接货成本更低'
    })
    expect(outcome.audienceText).toBe('ETH 合约短线客')
  })

  it('硬时效线：事件/发布时刻过期 → 1 次调用即停 event-stale；policy 6 天照常、8 天拦；事件时间未知记一笔', async () => {
    const runWith = async (facts: string, eventKind: string, publishedAt = '2026-12-09T01:40:00.000Z') => {
      const raw = JSON.parse(shot({ facts })) as Record<string, unknown>
      raw.score = { ...(raw.score as Record<string, unknown>), eventKind }
      const h = harness(JSON.stringify(raw))
      const outcome = await runRounds({
        runId: 'mi-ar-stale', snapshot, invokeText: h.invokeText, language: 'zh-CN',
        publishedAt, eventKind
      })
      return { outcome, calls: h.invokeTextMock.mock.calls.length }
    }
    const stale = await runWith('事件发生在 2026-12-06 00:00 UTC，资金被取走。', 'exploit')
    expect(stale.calls).toBe(1)
    expect(stale.outcome).toMatchObject({ ok: false, errorCode: 'event-stale' })
    if (!stale.outcome.ok) expect(stale.outcome.detailCode).toContain('不能：事件已过时效')
    const relaxed = await runWith('政策于 2026-12-03 00:00 UTC 发布。', 'policy')
    expect(relaxed.calls).toBe(1)
    expect(relaxed.outcome.ok).toBe(true)
    const tooOld = await runWith('政策于 2026-12-01 00:00 UTC 发布。', 'policy')
    expect(tooOld.calls).toBe(1)
    expect(tooOld.outcome).toMatchObject({ ok: false, errorCode: 'event-stale' })

    const lines: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { lines.push(String(line)) })
    setAnalysisDiagnosticLog(() => undefined)
    try {
      const unknown = await runWith('一名用户把种子短语交给了冒充客服的人。', 'exploit')
      expect(unknown.calls).toBe(1)
      expect(unknown.outcome.ok).toBe(true)
      expect(lines.join('\n')).toContain('MI_NEWS_EVENT_TIME_UNKNOWN')
    } finally {
      log.mockRestore()
      resetAnalysisDiagnosticLog()
    }
  })

  it('盯盘时刻/动量引用只记内部事件，不拦稿；情绪方向沿用触发事实', async () => {
    const lines: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { lines.push(String(line)) })
    try {
      const h = harness(shot({
        facts: '事件发生在 2026-12-09 01:00 UTC，资金被取走。',
        market: '影响 BTC 现货，8 小时资金流决定节奏。'
      }))
      const outcome = await runRounds({ runId: 'mi-ar-mom', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
      expect(outcome.ok).toBe(true)
      if (!outcome.ok) return
      expect(outcome.body.outlook.direction).toBe('bearish')
      expect(lines.join('\n')).toContain('MI_NEWS_JUDGEMENT_MOMENTUM_CITED')
    } finally {
      log.mockRestore()
    }
  })

  it('旧题面里的行为约束原样收进新题面（facts/经济影响/失效条件/深评），且代码不做内容门禁', async () => {
    const h = harness(shot())
    await runRounds({ runId: 'mi-ar-constraints', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
    const user = h.requests[0]!.messages[1]!.content
    expect(user).toContain('120 字以内')
    expect(user).toContain('标题已经说过的内容不要复述')
    expect(user).toContain('不评价、不预测')
    expect(user).toContain('影响持续多久')
    expect(user).toContain('不许编')
    expect(user).toContain('不要把短周期价格动量当依据')
    expect(user).toContain('点名一个具体矛盾')
    expect(user).toContain('同时说得出下面两句')
    // 题面中方向词只以否定形式出现
    for (const line of user.split('\n')) {
      if (!/偏多|偏空|中性|注意风险|值得关注/u.test(line)) continue
      expect(line).toMatch(/不要|不许|不写/u)
    }
  })
})
