import { describe, expect, it, vi } from 'vitest'

import type { AgentFact, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import { buildNewsAnalysisMessages } from '@capabilities/intelligence'
import { newsPromptSlicePolicy, selectNewsPromptFacts, selectNewsRelevantReadings } from '@capabilities/intelligence'
import { validateNewsInterpretation } from '@capabilities/intelligence'
import { createSourceCatalog } from '@capabilities/data-sources/browser'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

const catalog = createSourceCatalog(sourceCatalogEntries)

/**
 * 新闻线切片（用户 2026-12-07，Chief 派工）。
 *
 * 真机实测：一次新闻分析的 user 消息 148–166KB，其中 158–163KB 是冻结证据（163 条事实 +
 * 118 条证据引用）。这条线没有切片，市场五问有。切片后应落到 10KB 量级，且判据一条不放松。
 */
const asOf = '2026-12-07T03:38:16.000Z'
const itemId = 'item-binance-square-news:396159281387645'

function marketFact(index: number): AgentFact {
  const domains = ['macro', 'capital', 'funding', 'cross-asset'] as const
  return {
    factId: `mi-fact-market-${index}`,
    evidenceRefId: `mi-ev-market-${index}`,
    metric: `metric-${index % 7}`,
    domain: domains[index % domains.length]!,
    subject: `subject-${index % 5}`,
    value: index + 0.5,
    unit: 'percent',
    observedAt: new Date(Date.parse(asOf) - index * 60_000).toISOString(),
    sourceLabel: '官方'
  } as unknown as AgentFact
}

function calendarFact(index: number): AgentFact {
  return {
    factId: `mi-fact-calendar-${index}`,
    evidenceRefId: `mi-ev-calendar-${index}`,
    metric: 'scheduled-at',
    domain: 'macro',
    subject: `US.CPI.${index}`,
    value: '2026-12-08T13:30:00.000Z',
    unit: null,
    observedAt: new Date(Date.parse(asOf) + index * 3_600_000).toISOString()
  } as unknown as AgentFact
}

function triggerFact(): AgentFact {
  return {
    factId: `triggered-news:${itemId}`,
    evidenceRefId: `news:${itemId}`,
    metric: 'news-sentiment',
    domain: 'sentiment',
    subject: 'BTC',
    subjectLabel: 'Copper Falls in Asian Trading; ANZ Says Weak Risk Appetite May Add Pressure',
    sourceId: 'binance-square-news',
    value: '据路透报道，铜价在亚洲时段下跌，ANZ 认为风险偏好走弱可能带来额外压力。',
    unit: null,
    observedAt: '2026-12-07T02:32:00.000Z',
    publishedAt: '2026-12-07T02:32:00.000Z'
  } as unknown as AgentFact
}

/** 与真机同量级的整包：1 条触发 + 1 条新闻证据 + 150 条盘面 + 11 条日历。 */
function bigSnapshot(): EvidenceSnapshot {
  const newsEvidence = { ...marketFact(1), factId: 'mi-fact-news-extra', evidenceRefId: `news:${itemId}`, domain: 'sentiment', metric: 'event-excerpt' } as unknown as AgentFact
  const facts = [triggerFact(), newsEvidence, ...Array.from({ length: 150 }, (_, index) => marketFact(index)), ...Array.from({ length: 11 }, (_, index) => calendarFact(index))]
  return {
    id: 'mi-es-slice', schemaVersion: 1, eventGroupId: 'mi-eg-slice', asOf, dataCutoff: asOf,
    snapshotHash: 'h', profileId: 'crypto-market-analysis-v1',
    facts, missingDomains: [], caveats: [],
    evidenceRefs: facts.map(fact => ({ evidenceRefId: fact.evidenceRefId! })),
    sourceHealth: [], createdAt: asOf, policyVersion: 'p',
    trigger: { source: 'intelligence-item', itemId, factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}` }
  } as unknown as EvidenceSnapshot
}

describe('新闻线切片', () => {
  it('sends only what this news needs, and logs both sizes', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const messages = buildNewsAnalysisMessages(bigSnapshot())
    const user = messages.find(message => message.role === 'user')!
    const bytes = Buffer.byteLength(String(user.content), 'utf8')
    const marked = log.mock.calls.map(call => call.map(String).join(' ')).find(line => line.includes('MI_NEWS_PROMPT_SLICE'))!
    log.mockRestore()
    // 两个数都打出来：切片前是 148–166KB，切片后必须落到 10KB 量级。
    expect(marked).toContain(`"factsTotal":163`)
    expect(marked).toContain('"factsSent":')
    expect(marked).toContain(`"bytes":${bytes}`)
    expect(bytes).toBeLessThanOrEqual(newsPromptSlicePolicy.expectedMaximumBytes)
    // 发出的条数必须是「用得上的一小撮」，不是整包。
    expect(Number(/\"factsSent\":(\d+)/.exec(marked)![1])).toBeLessThan(30)
  })

  it('still carries the trigger item and its own evidence reference', () => {
    const slice = selectNewsPromptFacts({ facts: bigSnapshot().facts, asOf, trigger: bigSnapshot().trigger })
    expect(slice.triggerFact?.factId).toBe(`triggered-news:${itemId}`)
    expect(slice.facts.some(fact => fact.evidenceRefId === `news:${itemId}`)).toBe(true)
    // 盘面读数够写两条 check，且都在快照里（切片只挑，不造）。
    expect(slice.marketFacts.length).toBeGreaterThanOrEqual(2)
    expect(slice.marketFacts.length).toBeLessThanOrEqual(newsPromptSlicePolicy.maximumMarketFacts)
    const handles = buildAnalysisReferenceMap({ facts: slice.facts, evidenceRefs: bigSnapshot().evidenceRefs })
    expect(handles.evidenceHandleById.get(`news:${itemId}`)).toBeDefined()
  })

  it('only sends facts whose evidence the validator will accept (citable evidence)', () => {
    // 校验第 5 条：读数引用的证据必须在快照证据清单里。切片如果挑了一条引用不上的事实，
    // 模型照抄就是一个 `analysis-missing-evidence`——2026-12-07 那三条 query 引用失败里有一半是这条。
    const snapshot = bigSnapshot()
    const citable = snapshot.evidenceRefs.map(ref => ref.evidenceRefId).filter(id => !id.startsWith('mi-ev-market-0'))
    const slice = selectNewsPromptFacts({
      facts: snapshot.facts, asOf, trigger: snapshot.trigger, citableEvidenceRefIds: citable
    })
    for (const fact of [...slice.marketFacts, ...slice.calendarFacts]) {
      expect(citable).toContain(fact.evidenceRefId)
    }
    // 触发条目那条不受影响：它的身份承担「读的是这条内容」，不靠 check 引用。
    expect(slice.triggerFact?.factId).toBe(`triggered-news:${itemId}`)
  })

  it('keeps daily fundamentals in the slice instead of filling it with hourly price returns', () => {
    // 2026-12-08 实测：切片只挑了 12 条 cross-asset 小时收益，ETF 净流/费率被挤掉，
    // 模型于是说「市场读数读不出来」，而快照里明明有。这里钉住「每个域至少一条」。
    const hourly = Array.from({ length: 30 }, (_, index) => ({
      factId: `mi-fact-hourly-${index}`, evidenceRefId: `mi-ev-hourly-${index}`,
      metric: 'price-return-24h', domain: 'cross-asset', subject: 'BTC',
      value: 1, unit: 'percent', observedAt: new Date(Date.parse(asOf) - index * 60_000).toISOString()
    })) as unknown as AgentFact[]
    const etf = { ...hourly[0]!, factId: 'mi-fact-etf', evidenceRefId: 'mi-ev-etf', metric: 'etf-net-flow-usd', domain: 'capital', observedAt: '2026-12-05T00:00:00.000Z' }
    const funding = { ...hourly[1]!, factId: 'mi-fact-funding', evidenceRefId: 'mi-ev-funding', metric: 'funding-rate-percent', domain: 'funding', observedAt: '2026-12-05T00:00:00.000Z' }
    const slice = selectNewsPromptFacts({ facts: [...hourly, etf, funding] as never, asOf })
    const metrics = slice.marketFacts.map(fact => fact.metric)
    expect(metrics).toContain('etf-net-flow-usd')
    expect(metrics).toContain('funding-rate-percent')
    // 2026-12-09 起小时级收益不再进切片（价格动量归行情面板）：域覆盖仍要，但不再靠它凑数。
    expect(metrics).not.toContain('price-return-24h')
    expect(new Set(slice.marketFacts.map(fact => fact.domain))).toEqual(new Set(['capital', 'funding']))
  })

  it('keeps validation passing on the sliced message: two real readings still satisfy the contract', () => {
    // 切片后模型手上只有十几条读数，校验仍按整份快照判——只要它引的是真读数就通过。
    const snapshot = bigSnapshot()
    const slice = selectNewsPromptFacts({ facts: snapshot.facts, asOf, trigger: snapshot.trigger })
    const handles = buildAnalysisReferenceMap({ facts: slice.facts, evidenceRefs: snapshot.evidenceRefs })
    const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!
    const clock = (iso: string): string => formatShellInstant(iso, { timeZone: 'UTC', locale: 'zh-CN', precision: 'minute' })
    const first = slice.marketFacts[0]!
    const second = slice.marketFacts[1]!
    const output = {
      what: { evidenceRef: e(`news:${itemId}`), actor: '据报道，', action: '铜价在亚洲时段下跌。', whyRelated: '风险偏好走弱，对 BTC 偏空。', stance: 'bearish' },
      reading: {
        checks: [
          { evidenceRef: e(first.evidenceRefId!), effect: 'supports', statement: `读数 ${clock(first.observedAt!)}。` },
          { evidenceRef: e(second.evidenceRefId!), effect: 'contradicts', statement: `读数 ${clock(second.observedAt!)}。` }
        ],
        contradiction: true, verdict: 'supports'
      },
      outlook: {
        direction: 'bearish',
        mechanism: '短期偏空。若资金流转正则这个判断作废。',
        watchFor: [{ refKind: 'fact', ref: handles.factHandleById.get(first.factId)! }],
        invalidation: { refKind: 'fact', factRef: handles.factHandleById.get(second.factId)! }
      },
      gaps: []
    }
    const result = validateNewsInterpretation(JSON.stringify(output), {
      facts: snapshot.facts.map(fact => ({ factId: fact.factId, evidenceRefId: fact.evidenceRefId, metric: fact.metric, domain: fact.domain, observedAt: fact.observedAt, value: fact.value })),
      evidenceRefs: snapshot.evidenceRefs,
      trigger: snapshot.trigger
    }, { catalog: catalog, timeZone: 'UTC', proseLanguage: 'zh-CN' })
    expect(result.ok).toBe(true)
  })
})

describe('短周期动量不是解读的依据（用户 2026-12-09）', () => {
  const fact = (factId: string, metric: string, value: number, evidenceRefId: string) => ({
    factId, evidenceRefId, metric, subject: 'BTC', value, unit: 'percent', observedAt: '2026-12-09T01:00:00.000Z',
    domain: metric.startsWith('price-return') ? 'cross-asset' : 'capital'
  })
  const base = {
    asOf: '2026-12-09T02:00:00.000Z',
    evidenceRefs: [{ evidenceRefId: 'ev-news' }],
    facts: [
      fact('t', 'news-sentiment', 1, 'ev-news'),
      fact('m8', 'price-return-8h', -0.65, 'ev-8h'),
      fact('m24', 'price-return-24h', -1.2, 'ev-24h'),
      fact('m3d', 'price-return-3d', 5.5, 'ev-3d'),
      fact('etf', 'etf-net-flow-usd', -2.9, 'ev-etf')
    ]
  } as never

  it('leaves hourly and three-day returns out of an ordinary news item', () => {
    const slice = selectNewsPromptFacts({ ...(base as Record<string, unknown>), citableEvidenceRefIds: ['ev-news', 'ev-8h', 'ev-24h', 'ev-3d', 'ev-etf'] } as never)
    const metrics = slice.marketFacts.map(item => item.metric)
    expect(metrics).not.toContain('price-return-8h')
    expect(metrics).not.toContain('price-return-24h')
    expect(metrics).not.toContain('price-return-3d')
    expect(metrics).toContain('etf-net-flow-usd')
  })

  it('keeps them when the news itself is a price move', () => {
    const slice = selectNewsPromptFacts({
      ...(base as Record<string, unknown>), priceIsTheNews: true,
      citableEvidenceRefIds: ['ev-news', 'ev-8h', 'ev-24h', 'ev-3d', 'ev-etf']
    } as never)
    expect(slice.marketFacts.map(item => item.metric)).toContain('price-return-8h')
  })
})

/**
 * 2026-12-11 真机回归：当天新闻源开始给**英文**条目（`Bank of Japan Sees Conditions for Further Rate
 * Hikes…`），而主题词表只有中文（利率/加息/央行…），于是一条读数都没选中 → 题面写「没有相关读数」→
 * 模型回「都不沾」→ 第二段（change）空 → 存盘判失败（当天 25 条 `analysis-storage-failed`）。
 *
 * 判据只认新闻里点名的东西（资产名、宏观事件词），中英都要认：这决定**发给模型什么**，
 * 不是判它写得对不对（AI 输出不设内容闸）。
 */
describe('读数按主题筛：英文条目也要认得出主题', () => {
  function fact(domain: 'macro' | 'capital' | 'funding' | 'cross-asset', subject: string, metric: string): AgentFact {
    return { factId: `${domain}-${metric}`, evidenceRefId: `ev-${domain}-${metric}`, domain, subject, metric, value: 1, unit: null, observedAt: asOf } as unknown as AgentFact
  }
  const facts = [
    fact('macro', 'US', 'cpi-yoy'),
    fact('cross-asset', 'DXY', 'index'),
    fact('capital', 'BTC', 'etf-net-flow-usd'),
    fact('funding', 'BTC', 'funding-rate-percent')
  ]

  it('keeps macro readings for an English central-bank story', () => {
    const kept = selectNewsRelevantReadings(
      facts,
      'Bank of Japan Sees Conditions for Further Rate Hikes After Its Next Move, Market Sources Say bearish · strength 3/5'
    )
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.map(keptFact => keptFact.domain).sort()).toEqual(['cross-asset', 'macro'])
  })

  it('keeps funding readings for an English crypto story', () => {
    const kept = selectNewsRelevantReadings(facts, 'BlackRock bitcoin ETF logs record daily inflows · strength 4/5')
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.every(keptFact => keptFact.domain === 'capital' || keptFact.domain === 'funding')).toBe(true)
  })

  it('still gives nothing to a story about neither crypto nor macro', () => {
    expect(selectNewsRelevantReadings(facts, '艺术品代币化平台完成新一轮融资')).toEqual([])
  })
})
