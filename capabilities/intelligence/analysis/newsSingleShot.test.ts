import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { runNewsInterpretationRounds } from '@capabilities/intelligence'
import { newsRoundsFailureCodeOf } from './analysisNewsRoundsIo'
import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { NEWS_SENTIMENT_EVENT_KINDS } from '../schema/newsSentiment'
import type { NewsHandoffWriteInput } from './monkeyHandoffWrite'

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

const PASS_SCORE = { s1: 2, s2: 2, s3: 1, s4: 1, s5: 2 }
const HIGH_SCORE = { s1: 3, s2: 3, s3: 2, s4: 2, s5: 3 }

function objectOf(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    score: {
      ...PASS_SCORE,
      s1Reason: '金额约 986 万美元', s2Reason: '波及交易所', s3Reason: '托管规则', s4Reason: '一年几次', s5Reason: '事件 1 小时前',
      systemic: true, sensitivity: 'medium', eventKind: 'exploit', interestRelevance: 7
    },
    facts: '币安把约 24.86 万枚比特币转入新钱包，因公钥暴露。',
    market: '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。',
    readings: [
      { letter: 'A', effect: 'supports', reason: '价格没跟着涨，抛压没有兑现' },
      { letter: 'B', effect: 'contradicts', reason: 'ETF 还在净流出' }
    ],
    invalidation: '若 ETF 净流转正，这个判断不成立。',
    economicImpact: '交易所损失约 986 万美元，持币人账面亏损，影响按周。',
    audience: { cared: 'ETH 合约短线客', harmed: 'ETH 永续多头，资金费率转负后账面承压', benefited: '做市商，价差扩大，接货成本更低' },
    deepReview: { transfer: false },
    ...overrides
  }
}

function harness(responses: readonly (string | ((request: { taskId: string; messages: readonly { role: string; content: string }[] }) => string))[]) {
  let index = 0
  const requests: Array<{ taskId: string; messages: readonly { role: string; content: string }[] }> = []
  const invokeText = vi.fn(async (request: { taskId: string; messages: readonly { role: string; content: string }[] }) => {
    requests.push(request)
    const response = responses[Math.min(index, responses.length - 1)]!
    index += 1
    const text = typeof response === 'function' ? response(request) : response
    return { ok: true as const, text }
  })
  return { invokeText: invokeText as never, invokeTextMock: invokeText, requests }
}

function invoke(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify(objectOf(overrides))
}

describe('N36 一单一次调用（单次结构化输出）', () => {
  it('通过门槛的完整对象：invokeText 恰好 1 次、calls=1，系统/用户两条消息、所有字段映射且题面含读数清单与 schema', async () => {
    const h = harness([invoke()])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      readInterestProfile: () => ({ topics: ['BTC', 'ETF'], threshold: 5, enabled: true, updatedAt: '' })
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(h.requests).toHaveLength(1)
    expect(h.requests[0]!.taskId).toBe('mi-ar-1:q1')
    expect(h.requests[0]!.messages.map((message) => message.role)).toEqual(['system', 'user'])
    const system = h.requests[0]!.messages[0]!.content
    const user = h.requests[0]!.messages[1]!.content
    expect(system).toContain('只输出一个 JSON 对象')
    expect(user).toContain('"score"')
    expect(user).toContain('readingsNote')
    expect(user).toContain('本次可用的盘面读数如下')
    // 读数清单整条分析只贴一次：一行一条 A/B 编号
    expect(user.match(/本次可用的盘面读数如下/g)).toHaveLength(1)
    expect(user).toContain('A. ')

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.calls).toBe(1)
    expect(outcome.paragraphs.summary).toContain('币安')
    expect(outcome.paragraphs.change).toBe('印证：价格没跟着涨，抛压没有兑现；否证：ETF 还在净流出')
    expect(outcome.paragraphs.causalChain).toContain('若 ETF 净流转正')
    expect(outcome.body.what).toMatchObject({
      evidenceRefId: 'news:item-1', actor: '', action: '币安把约 24.86 万枚比特币转入新钱包，因公钥暴露。',
      whyRelated: '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。', stance: 'bearish'
    })
    expect(outcome.body.reading).toEqual({
      checks: [
        { evidenceRefId: 'ev-2', effect: 'supports', statement: '价格没跟着涨，抛压没有兑现' },
        { evidenceRefId: 'ev-1', effect: 'contradicts', statement: 'ETF 还在净流出' }
      ],
      contradiction: true, verdict: 'supports'
    })
    expect(outcome.body.outlook).toMatchObject({
      direction: 'bearish',
      mechanism: '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。',
      invalidationText: '若 ETF 净流转正，这个判断不成立。',
      economicImpactText: '交易所损失约 986 万美元，持币人账面亏损，影响按周。',
      invalidation: { refKind: 'instant', at: '2026-12-09T02:00:00.000Z' },
      watchFor: []
    })
    expect(outcome.body.gaps).toEqual([])
    expect(outcome.body.deepReview).toEqual({ transfer: false })
    expect(outcome.body.audience).toEqual({
      cared: 'ETH 合约短线客',
      harmed: 'ETH 永续多头，资金费率转负后账面承压',
      benefited: '做市商，价差扩大，接货成本更低'
    })
    expect(outcome.audienceText).toBe('ETH 合约短线客')
    expect(outcome.body.magnitude).toMatchObject({
      s1: 2, s2: 2, s3: 1, s4: 1, s5: 2, score: 22, magnitude: 6,
      systemic: true, sensitivity: 'medium', eventKind: 'exploit', interestRelevance: 7,
      s1Reason: '金额约 986 万美元'
    })
    // 模型自报总分/展示分不采用
    const injected = JSON.stringify({
      ...objectOf(),
      score: { ...objectOf().score as object, score: 39, magnitude: 10 }
    })
    const injectedHarness = harness([injected])
    const injectedOutcome = await runNewsInterpretationRounds({ runId: 'mi-ar-inj', snapshot, invokeText: injectedHarness.invokeText, language: 'zh-CN' })
    expect(injectedHarness.invokeTextMock).toHaveBeenCalledTimes(1)
    if (!injectedOutcome.ok) throw new Error('expected ok')
    expect(injectedOutcome.body.magnitude).toMatchObject({ score: 22, magnitude: 6 })
  })

  it('深评档 + 交接候选在同一次对象内完成：仍 1 次调用，deepReview 采用且 handoff 写侧收到对象答案（池过滤/候选校验）', async () => {
    const handoffInputs: NewsHandoffWriteInput[] = []
    const queryMacroReleases = vi.fn(async () => ({
      state: 'available',
      releases: [
        { releaseKey: 'us-cpi|2026-12', title: 'CPI', scheduledAt: '2026-12-09T01:30:00.000Z', eligibility: { eligible: true } },
        { releaseKey: 'us-fomc|2026-12-17', title: 'FOMC', scheduledDate: '2026-12-17', eligibility: { eligible: true } }
      ]
    }))
    const h = harness([invoke({
      score: { ...HIGH_SCORE, sensitivity: 'high', eventKind: 'corporate' },
      economicImpact: '紧急补充',
      deepReview: { transfer: true, reason: '报道说 5.71 亿，快照是 4.9 亿，合规团队要改流程' },
      handoff: {
        type: 'corporate-action', subject: '英伟达 / 黄仁勋', fact: '英伟达宣布黄仁勋辞任 CEO。',
        confirmation: 'official', confirmationBasis: '英伟达官网公告',
        instruments: ['NVDA', 'AMD'], gaps: ['原文没写生效时间'], relatedReleaseKey: 'us-cpi|2026-12'
      }
    })])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-deep', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z',
      queryMacroReleases: queryMacroReleases as never,
      recordNewsHandoff: async (input) => { handoffInputs.push(input) }
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(queryMacroReleases).toHaveBeenCalled()
    // 交接候选/池/闭集/关系键必须一次写进同一题面
    const user = h.requests[0]!.messages[1]!.content
    expect(user).toContain('us-cpi|2026-12')
    expect(user).toContain('us-fomc|2026-12-17')
    expect(user).toContain('corporate-action')
    expect(user).toContain('multi-source')
    expect(user).toContain('NVDA')
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.calls).toBe(1)
    expect(outcome.body.magnitude).toMatchObject({ score: 35, eventKind: 'corporate', sensitivity: 'high' })
    expect(outcome.body.deepReview).toEqual({ transfer: true, reason: '报道说 5.71 亿，快照是 4.9 亿，合规团队要改流程' })
    expect(outcome.body.confirmation).toBe('official')
    expect(handoffInputs).toHaveLength(1)
    expect(handoffInputs[0]).toMatchObject({
      itemId: 'item-1', eventKind: 'corporate', score: 35,
      answer: {
        type: 'corporate-action', subject: '英伟达 / 黄仁勋', fact: '英伟达宣布黄仁勋辞任 CEO。',
        confirmation: 'official', confirmationBasis: '英伟达官网公告',
        affectedSymbols: ['NVDA'], outOfPoolSymbols: ['AMD'],
        gaps: ['原文没写生效时间', '池外标的：AMD'], relatedReleaseKey: 'us-cpi|2026-12'
      }
    })
    // 不写自造时刻/事件键
    expect(JSON.stringify(handoffInputs[0]!.answer)).not.toContain('eventKey')
    expect(JSON.stringify(handoffInputs[0]!.answer)).not.toContain('confirmedAt')
  })

  it('低分：仅 1 次调用、不修其它字段；eventKind 在门槛前回写（低分也回写/清 NULL）；不写交接', async () => {
    const writebacks: Array<{ itemId: string; eventKind: string | undefined }> = []
    const handoff = vi.fn(async (_input: NewsHandoffWriteInput) => undefined)
    const h = harness([invoke({
      score: { s1: 0, s2: 0, s3: 0, s4: 0, s5: 0, eventKind: 'policy' },
      facts: '',
      readings: [],
      readingsNote: ''
    })])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-low', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      recordNewsEventKind: (itemId, eventKind) => { writebacks.push({ itemId, eventKind }) },
      recordNewsHandoff: handoff
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', detailCode: 'score=0', calls: 1 })
    expect(writebacks).toEqual([{ itemId: 'item-1', eventKind: 'policy' }])
    expect(handoff).not.toHaveBeenCalled()
  })

  it('未确认 rumor 候选：同一轮 market 句作为 leadReason 传给交接写侧，仍只调 1 次模型（不另问 lead）', async () => {
    const MARKET = '影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。'
    const handoffInputs: NewsHandoffWriteInput[] = []
    const h = harness([invoke({
      score: { ...HIGH_SCORE, sensitivity: 'medium', eventKind: 'policy' },
      market: MARKET,
      handoff: {
        type: 'policy', subject: '某监管', fact: '发布新规', confirmation: 'rumor',
        confirmationBasis: '单一来源', instruments: ['NVDA'], gaps: []
      }
    })])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-lead', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z', recordNewsHandoff: async (input) => { handoffInputs.push(input) }
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome).toMatchObject({ ok: true, calls: 1 })
    expect(handoffInputs).toHaveLength(1)
    expect(handoffInputs[0]).toMatchObject({
      eventKind: 'policy', leadReason: MARKET,
      answer: { confirmation: 'rumor', subject: '某监管', fact: '发布新规' }
    })

    const blank = harness([invoke({
      score: { ...HIGH_SCORE, sensitivity: 'medium', eventKind: 'policy' },
      market: '   ',
      handoff: {
        type: 'policy', subject: '某监管', fact: '发布新规', confirmation: 'rumor', instruments: ['NVDA']
      }
    })])
    const blankInputs: NewsHandoffWriteInput[] = []
    await runNewsInterpretationRounds({
      runId: 'mi-ar-lead-blank', snapshot, invokeText: blank.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z', recordNewsHandoff: async (input) => { blankInputs.push(input) }
    })
    expect(blank.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(blankInputs).toHaveLength(1)
    expect(blankInputs[0]).not.toHaveProperty('leadReason')
  })

  it('过期 + facts 缺失/形状坏：仍只调用 1 次、不触发修复，直接 event-stale', async () => {
    for (const factsValue of [undefined, 42, '', '   ']) {
      const raw = objectOf()
      if (factsValue === undefined) delete raw.facts
      else raw.facts = factsValue
      const h = harness([JSON.stringify(raw)])
      const outcome = await runNewsInterpretationRounds({
        runId: 'mi-ar-stale', snapshot, invokeText: h.invokeText, language: 'zh-CN',
        publishedAt: '2026-12-04T00:00:00.000Z',
        eventKind: 'exploit'
      })
      expect(h.invokeTextMock, String(factsValue)).toHaveBeenCalledTimes(1)
      expect(outcome, String(factsValue)).toMatchObject({ ok: false, errorCode: 'event-stale', calls: 1 })
      if (outcome.ok) return
      expect(outcome.detailCode).toContain('不能：事件已过时效')
    }
    // 事件文本自身过期（facts 有效）同样 1 次即停，不因 readings 缺失去修复
    const staleByEvent = JSON.stringify(objectOf({ facts: '事件发生在 2026-12-01 00:00 UTC，资金被取走。', readings: [] }))
    const h = harness([staleByEvent])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-stale2', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z', eventKind: 'exploit'
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome).toMatchObject({ ok: false, errorCode: 'event-stale', calls: 1 })
  })

  it('facts 首次缺失/坏、发布时刻在窗内、修复后 facts 露出过期事件日期 → 复判 event-stale（实际 2 次调用、不写交接不发布）', async () => {
    for (const badFacts of [undefined, 42] as const) {
      const firstRaw = objectOf({ score: { ...PASS_SCORE, eventKind: 'exploit' } })
      if (badFacts === undefined) delete firstRaw.facts
      else firstRaw.facts = badFacts
      const repaired = invoke({
        score: { ...PASS_SCORE, eventKind: 'exploit' },
        facts: '事件发生在 2026-12-01 00:00 UTC，资金被取走。'
      })
      const handoff = vi.fn(async (_input: NewsHandoffWriteInput) => undefined)
      const h = harness([JSON.stringify(firstRaw), repaired])
      const outcome = await runNewsInterpretationRounds({
        runId: 'mi-ar-reeval-stale', snapshot, invokeText: h.invokeText, language: 'zh-CN',
        publishedAt: '2026-12-09T01:40:00.000Z', eventKind: 'exploit', recordNewsHandoff: handoff
      })
      expect(h.invokeTextMock, String(badFacts)).toHaveBeenCalledTimes(2)
      expect(outcome, String(badFacts)).toMatchObject({ ok: false, errorCode: 'event-stale', calls: 2 })
      if (!outcome.ok) expect(outcome.detailCode).toContain('不能：事件已过时效')
      expect(handoff, String(badFacts)).not.toHaveBeenCalled()
    }
  })

  it('可缺席项缺失/局部坏不修复不失败；readingsNote 可作有效说明；未知 eventKind 缺席不成功也不失败', async () => {
    const h = harness([JSON.stringify({
      score: { ...PASS_SCORE, eventKind: 'made-up', sensitivity: 'extreme', systemic: 'yes' },
      facts: '一名用户把种子短语交给了冒充客服的人。',
      readings: [],
      readingsNote: '都不沾——这轮没有可对照的读数。',
      market: 123,
      invalidation: {},
      economicImpact: ['x'],
      audience: '不是对象',
      deepReview: { transfer: 'yes' }
    })])
    const writebacks: Array<{ eventKind: string | undefined }> = []
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-min', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      recordNewsEventKind: (_id, kind) => { writebacks.push({ eventKind: kind }) },
      publishedAt: '2026-12-09T01:40:00.000Z'
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.calls).toBe(1)
    expect(outcome.paragraphs.change).toBe('都不沾——这轮没有可对照的读数。')
    expect(outcome.body.reading).toEqual({ checks: [], contradiction: false, verdict: 'supports' })
    expect(outcome.body.what.whyRelated).toBe('')
    expect(outcome.body.outlook.invalidationText).toBeUndefined()
    expect(outcome.body.outlook.economicImpactText).toBeUndefined()
    expect(outcome.body.audience).toBeUndefined()
    expect(outcome.body.deepReview).toEqual({ transfer: false })
    expect(outcome.body.magnitude?.eventKind).toBeUndefined()
    expect(outcome.body.magnitude?.sensitivity).toBeUndefined()
    expect(outcome.body.magnitude?.systemic).toBeUndefined()
    expect(writebacks).toEqual([{ eventKind: undefined }])
  })
})

describe('N37 结构校验、一次修复与失败', () => {
  it('非 JSON → 恰好 1 次修复（同题面+schema+缺陷清单），修后成功 calls=2；修复消息只提形状、不给内容意见', async () => {
    const h = harness(['not-json', invoke()])
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-repair', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(h.requests[1]!.taskId).toBe('mi-ar-repair:q1:repair')
    expect(h.requests[1]!.messages.length).toBeGreaterThanOrEqual(3)
    expect(h.requests[1]!.messages[0]).toEqual(h.requests[0]!.messages[0])
    expect(h.requests[1]!.messages[1]).toEqual(h.requests[0]!.messages[1])
    const repairText = h.requests[1]!.messages[2]!.content
    expect(repairText).toMatch(/JSON|not-json|形状/)
    expect(repairText).toContain('只修')
    expect(repairText).not.toMatch(/偏多|偏空/)
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.calls).toBe(2)
  })

  it('S1–S5 缺项/越界 → 修复；修后仍缺 → news-score-below-threshold / score-missing:<项>，不发布', async () => {
    const missingS1 = invoke({ score: { s2: 2, s3: 1, s4: 1, s5: 2, eventKind: 'policy' } })
    const repairOk = harness([missingS1, invoke()])
    const ok = await runNewsInterpretationRounds({ runId: 'mi-ar-fix', snapshot, invokeText: repairOk.invokeText, language: 'zh-CN' })
    expect(repairOk.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.calls).toBe(2)

    const stillMissing = harness([missingS1, invoke({ score: { s2: 2, s3: 1, s4: 1, s5: 2 } })])
    const fail = await runNewsInterpretationRounds({ runId: 'mi-ar-fixfail', snapshot, invokeText: stillMissing.invokeText, language: 'zh-CN' })
    expect(stillMissing.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(fail).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', detailCode: 'score-missing:s1', calls: 2 })

    const outOfRange = harness([invoke({ score: { ...PASS_SCORE, s1: 9 } }), invoke({ score: { ...PASS_SCORE, s1: 9 } })])
    const rangeFail = await runNewsInterpretationRounds({ runId: 'mi-ar-range', snapshot, invokeText: outOfRange.invokeText, language: 'zh-CN' })
    expect(outOfRange.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(rangeFail).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', detailCode: 'score-missing:s1', calls: 2 })
  })

  it('facts 缺失 / readings 空且无 readingsNote → 各 1 次修复；修后仍坏给对应具名失败，不写交接、不落半成品', async () => {
    const handoff = vi.fn(async (_input: NewsHandoffWriteInput) => undefined)
    const factsMissing = invoke({ facts: '   ' })
    const factsFix = harness([factsMissing, invoke()])
    expect((await runNewsInterpretationRounds({ runId: 'mi-ar-f', snapshot, invokeText: factsFix.invokeText, language: 'zh-CN', recordNewsHandoff: handoff })).ok).toBe(true)
    expect(factsFix.invokeTextMock).toHaveBeenCalledTimes(2)
    // eventKind exploit 非候选：仍走既有 recordNewsHandoff(base) 的 not-breaking，不带 answer
    expect(handoff).toHaveBeenCalledTimes(1)
    expect(handoff.mock.calls[0]![0]).not.toHaveProperty('answer')

    const factsStill = harness([factsMissing, factsMissing])
    const factsFail = await runNewsInterpretationRounds({ runId: 'mi-ar-ff', snapshot, invokeText: factsStill.invokeText, language: 'zh-CN' })
    expect(factsStill.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(factsFail).toMatchObject({ ok: false, errorCode: 'news-no-output', detailCode: 'news-no-output:summary', calls: 2 })

    const readingsEmpty = invoke({ readings: [], readingsNote: '' })
    const readingsFix = harness([readingsEmpty, invoke()])
    expect((await runNewsInterpretationRounds({ runId: 'mi-ar-r', snapshot, invokeText: readingsFix.invokeText, language: 'zh-CN' })).ok).toBe(true)
    expect(readingsFix.invokeTextMock).toHaveBeenCalledTimes(2)
    const readingsStill = harness([readingsEmpty, readingsEmpty])
    const readingsFail = await runNewsInterpretationRounds({ runId: 'mi-ar-rr', snapshot, invokeText: readingsStill.invokeText, language: 'zh-CN' })
    expect(readingsStill.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(readingsFail).toMatchObject({ ok: false, errorCode: 'news-no-output', detailCode: 'news-no-output:change', calls: 2 })
  })

  it('同一答复同时缺 facts 与有效 readings：唯一一次修复同时列出两处缺陷路径；修后双好 ok，仍双缺 summary，只修 facts 后 change', async () => {
    const bothBad = invoke({ facts: '   ', readings: [], readingsNote: '' })
    const fixOk = harness([bothBad, invoke()])
    const ok = await runNewsInterpretationRounds({ runId: 'mi-ar-both-fix', snapshot, invokeText: fixOk.invokeText, language: 'zh-CN' })
    expect(fixOk.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.calls).toBe(2)
    const repairText = fixOk.requests[1]!.messages[2]!.content
    expect(repairText).toContain('- facts')
    expect(repairText).toContain('- readings')

    const stillBoth = harness([bothBad, bothBad])
    const failBoth = await runNewsInterpretationRounds({ runId: 'mi-ar-both-fail', snapshot, invokeText: stillBoth.invokeText, language: 'zh-CN' })
    expect(stillBoth.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(failBoth).toMatchObject({ ok: false, errorCode: 'news-no-output', detailCode: 'news-no-output:summary', calls: 2 })

    const fixedFactsOnly = harness([bothBad, invoke({ readings: [], readingsNote: '' })])
    const failChange = await runNewsInterpretationRounds({ runId: 'mi-ar-both-change', snapshot, invokeText: fixedFactsOnly.invokeText, language: 'zh-CN' })
    expect(fixedFactsOnly.invokeTextMock).toHaveBeenCalledTimes(2)
    expect(failChange).toMatchObject({ ok: false, errorCode: 'news-no-output', detailCode: 'news-no-output:change', calls: 2 })
  })

  it('坏 JSON/非对象/容器坏 → 修复后仍坏给 news-output-shape-invalid + news-shape:<原因>，calls=2、不回退旧链、不再第三次', async () => {
    const cases = [
      ['[]', '[]'],
      ['"text"', '"text"'],
      [invoke({ readings: 'not-array' }), invoke({ readings: 'not-array' })],
      [invoke({ score: 'not-object' }), invoke({ score: 'not-object' })]
    ] as const
    for (const [first, second] of cases) {
      const h = harness([first, second])
      const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-shape', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
      expect(h.invokeTextMock).toHaveBeenCalledTimes(2)
      expect(outcome).toMatchObject({ ok: false, errorCode: 'news-output-shape-invalid', calls: 2 })
      if (outcome.ok) return
      expect(outcome.detailCode).toMatch(/^news-shape:/)
    }
  })

  it('readings 单条坏只丢该条并记 ignored，不修复不失败；抽查其余字段保留', async () => {
    const h = harness([invoke({
      readings: [
        { letter: 'A', effect: 'supports', reason: '有效 A' },
        { letter: 'Z', effect: 'supports', reason: '编号不在清单' },
        { letter: 'B', effect: 'yes', reason: 'effect 越界' },
        { letter: 'A', reason: '缺 effect' },
        'not-an-object',
        { letter: 'B', effect: 'contradicts' }
      ]
    })])
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-readings', snapshot, invokeText: h.invokeText, language: 'zh-CN' })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.reading.checks).toEqual([
      { evidenceRefId: 'ev-2', effect: 'supports', statement: '有效 A' }
    ])
    expect(outcome.ignoredLetters).toContain('Z')
    expect(outcome.paragraphs.change).toBe('印证：有效 A')
  })

  it('可缺席项局部坏（含深评档形状不符）不修复不失败；深评档 shape 坏 → deepReview 缺席', async () => {
    const h = harness([invoke({
      score: { ...HIGH_SCORE, eventKind: 'corporate' },
      deepReview: { transfer: 'yes', reason: '不是布尔' },
      handoff: 123,
      audience: { cared: '无', harmed: '不知道', benefited: ['x'] }
    })])
    const handoff = vi.fn(async (_input: NewsHandoffWriteInput) => undefined)
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-opt', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z', recordNewsHandoff: handoff
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.deepReview).toBeUndefined()
    expect(outcome.body.audience).toBeUndefined()
    expect(outcome.body.confirmation).toBeUndefined()
    // 候选但 handoff 形状坏：记内部诊断、不写交接、不判失败
    expect(handoff).not.toHaveBeenCalled()
  })

  it('news-output-shape-invalid 对外映射 existing emptyAnswer', () => {
    expect(newsRoundsFailureCodeOf('news-output-shape-invalid')).toBe(MARKET_ANALYSIS_ERROR_CODES.emptyAnswer)
    expect(newsRoundsFailureCodeOf('news-no-output')).toBe(MARKET_ANALYSIS_ERROR_CODES.emptyAnswer)
  })
})

describe('N38 出处校验保留、无内容门禁', () => {
  it('letter→evidenceRefId、闭集、池外标的、候选 releaseKey；非候选不写交接答案', async () => {
    const handoffInputs: NewsHandoffWriteInput[] = []
    const h = harness([invoke({
      score: { ...PASS_SCORE, eventKind: 'exploit' },
      handoff: {
        type: 'corporate-action', confirmation: 'official', instruments: ['NVDA'], relatedReleaseKey: 'fake|2026-12'
      }
    })])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-non', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z', recordNewsHandoff: async (input) => { handoffInputs.push(input) }
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.confirmation).toBeUndefined()
    expect(handoffInputs).toHaveLength(1)
    expect(handoffInputs[0]).not.toHaveProperty('answer')
  })

  it('候选 handoff：type/confirmation 闭集外不写、不猜；instruments 池外进 gaps；releaseKey 仅认候选', async () => {
    const handoffInputs: NewsHandoffWriteInput[] = []
    const h = harness([invoke({
      score: { ...PASS_SCORE, eventKind: 'policy' },
      handoff: {
        type: 'policy', confirmation: 'official', subject: '某监管', fact: '发布新规',
        instruments: ['NVDA', 'AMD', 'not a symbol'],
        gaps: ['单一来源'],
        relatedReleaseKey: 'fake|2026-12'
      }
    })])
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-cand', snapshot, invokeText: h.invokeText, language: 'zh-CN',
      publishedAt: '2026-12-09T01:40:00.000Z', recordNewsHandoff: async (input) => { handoffInputs.push(input) }
    })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.confirmation).toBe('official')
    expect(handoffInputs[0]!.answer).toMatchObject({
      type: 'policy', confirmation: 'official', affectedSymbols: ['NVDA'],
      outOfPoolSymbols: ['AMD'], gaps: ['单一来源', '池外标的：AMD']
    })
    expect((handoffInputs[0]!.answer as { relatedReleaseKey?: string }).relatedReleaseKey).toBeUndefined()
    // 不写自造时刻/事件键/方向
    const answerJson = JSON.stringify(handoffInputs[0]!.answer)
    expect(answerJson).not.toContain('eventKey')
    expect(answerJson).not.toContain('confirmedAt')
    expect(answerJson).not.toContain('direction')
  })

  it('不做方向词/关键词/字数门禁：超 120/60 字、写「偏多」都不失败、不截断、不改写', async () => {
    const longFacts = `币安因公钥暴露把约 24.86 万枚比特币转入新钱包，并宣布补偿方案，预计影响超过三万名用户与多家托管机构。${'补充事实'.repeat(40)}`
    const longImpact = `涉及金额 986 万美元，影响交易所与持币人的账本，持续约两周，可能继续扩大。${'继续影响'.repeat(20)}`
    const h = harness([invoke({
      facts: longFacts,
      market: '偏多：这会影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。',
      invalidation: '偏空：若 ETF 净流转正，这个判断不成立。',
      economicImpact: longImpact,
      audience: { cared: '做ETH合约短线客', harmed: '无', benefited: '做市商，价差扩大' },
      deepReview: { transfer: true, reason: `这组数据里 1,733 倍与 26 美元对不上，${'需要 OG 查充值'.repeat(5)}` },
      score: { ...HIGH_SCORE, eventKind: 'corporate' }
    })])
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-nogate', snapshot, invokeText: h.invokeText, language: 'zh-CN', publishedAt: '2026-12-09T01:40:00.000Z' })
    expect(h.invokeTextMock).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.paragraphs.summary).toBe(longFacts)
    expect(outcome.body.what.whyRelated).toBe('偏多：这会影响 BTC 现货与托管信心，经交易所净流出传导，一天内可见。')
    expect(outcome.body.outlook.invalidationText).toBe('偏空：若 ETF 净流转正，这个判断不成立。')
    expect(outcome.body.outlook.economicImpactText).toBe(longImpact)
    expect(outcome.body.deepReview).toMatchObject({ transfer: true, reason: expect.stringContaining('需要 OG 查充值') })
    expect(outcome.body.audience).toMatchObject({ cared: '做ETH合约短线客', benefited: '做市商，价差扩大' })
    expect(outcome.body.audience?.harmed).toBeUndefined()
  })

  it('eventKind 闭集 13 类：越界 → 缺席不回写 other；合法类回写；handoff 候选只认 5 类中的合法类型', async () => {
    const writebacks: Array<string | undefined> = []
    const h = harness([invoke({ score: { ...PASS_SCORE, eventKind: 'made-up' } })])
    const outcome = await runNewsInterpretationRounds({ runId: 'mi-ar-kind', snapshot, invokeText: h.invokeText, language: 'zh-CN', recordNewsEventKind: (_id, kind) => { writebacks.push(kind) } })
    expect(outcome.ok).toBe(true)
    expect(writebacks).toEqual([undefined])
    expect(NEWS_SENTIMENT_EVENT_KINDS.length).toBe(13)
  })
})
