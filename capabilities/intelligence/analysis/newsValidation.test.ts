import { expect, it } from 'vitest'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'

import type { AgentFact, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '@capabilities/briefing/browser'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import { newsInterpretationRules, toSummaryParagraphs, validateNewsInterpretation } from '@capabilities/intelligence'
import { createSourceCatalog } from '@capabilities/data-sources/browser'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

const catalog = createSourceCatalog(sourceCatalogEntries)

/**
 * 新闻线 13 条校验（R39 §4.3）。每条都用**合法基线 + 只改一处**的方式跑：
 * 断言的是「哪条规则被触发」，不是句子的措辞。
 */
const asOf = '2026-11-17T12:00:00.000Z'
const context = { catalog: catalog, timeZone: 'Asia/Shanghai', proseLanguage: 'zh-CN' as const }

function fact(overrides: Partial<AgentFact> & Pick<AgentFact, 'factId' | 'evidenceRefId'>): AgentFact {
  return {
    domain: 'capital', subject: 'BTC', metric: 'etf-net-flow-usd', value: '-2.92%', unit: 'percent',
    sourceId: 'source-a', sourceLabel: '源 A', observedAt: asOf, asOf, freshness: 'fresh', confidence: 1,
    comparability: 'comparable', ...overrides
  } as AgentFact
}

const facts: AgentFact[] = [
  fact({ factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1', domain: 'sentiment', metric: 'news-sentiment', value: 'bearish · strength 3/5｜title｜quote', observedAt: '2026-11-17T11:59:00.000Z' }),
  fact({ factId: 'fact-A', evidenceRefId: 'ev-A', metric: 'etf-net-flow-usd', value: '-2.92%', observedAt: '2026-11-17T11:30:00.000Z' }),
  fact({ factId: 'fact-B', evidenceRefId: 'ev-B', domain: 'funding', metric: 'funding-rate', value: '0.01%', observedAt: '2026-11-17T11:40:00.000Z' }),
  // 与 fact-A 同一观测时刻：用来验证「按不同时刻串去重」那条。
  fact({ factId: 'fact-E', evidenceRefId: 'ev-E', domain: 'cross-asset', metric: 'index-return', value: '-1.20%', observedAt: '2026-11-17T11:30:00.000Z' }),
  fact({ factId: 'fact-C', evidenceRefId: 'ev-C', domain: 'macro', metric: MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.eventName, value: 'CPI 发布', unit: null, observedAt: '2026-11-17T11:45:00.000Z' })
]
const snapshot = {
  facts,
  evidenceRefs: [
    { evidenceRefId: 'news:item-1' }, { evidenceRefId: 'ev-A' }, { evidenceRefId: 'ev-B' }, { evidenceRefId: 'ev-C' }, { evidenceRefId: 'ev-E' }
  ],
  trigger: { source: 'intelligence-item' as const, itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
} as unknown as Pick<EvidenceSnapshot, 'facts' | 'evidenceRefs' | 'trigger'>

const handles = buildAnalysisReferenceMap(snapshot as never)
const f = (factId: string): string => handles.factHandleById.get(factId)!
const e = (evidenceRefId: string): string => handles.evidenceHandleById.get(evidenceRefId)!
const time = (factId: string): string => formatShellInstant(
  facts.find(item => item.factId === factId)!.observedAt ?? '',
  { timeZone: context.timeZone, locale: 'zh-CN', precision: 'minute' }
)

function baseOutput(): Record<string, unknown> {
  return {
    what: {
      evidenceRef: e('news:item-1'), actor: '据报道，', action: '某公司宣布裁员。',
      whyRelated: '这会压低风险偏好，对 BTC 偏空。', stance: 'bearish'
    },
    reading: {
      checks: [
        { evidenceRef: e('ev-A'), effect: 'supports', statement: `ETF 净流出 ${'-2.92%'}，截至 ${time('fact-A')}。` },
        { evidenceRef: e('ev-B'), effect: 'supports', statement: `资金费率 ${'0.01%'}，截至 ${time('fact-B')}。` }
      ],
      contradiction: false,
      verdict: 'supports'
    },
    outlook: {
      direction: 'bearish',
      mechanism: '短期偏空。新闻压低风险偏好，若资金流转正则这个判断作废。',
      watchFor: [{ refKind: 'fact', ref: f('fact-A') }],
      invalidation: { refKind: 'fact', factRef: f('fact-B') }
    },
    gaps: [] as unknown[]
  }
}

it('判不了时正文只说一句人话，不出现内部词（2026-12-08）', () => {
  // 线上那六条：`市场读数读不出来；时间来源里没有。`——「读数/来源/快照/证据」都是我们内部的话。
  const paragraphs = toSummaryParagraphs({
    what: { evidenceRefId: 'news:item-1', actor: '据报道，', action: '某公司宣布裁员。', whyRelated: '风险偏好走弱，对 BTC 偏空。', stance: 'bearish' },
    reading: { checks: [], contradiction: false, verdict: 'unrelated' },
    outlook: { direction: 'range', mechanism: '内部机制描述', watchFor: [], invalidation: { refKind: 'fact', factId: 'fact-A' } },
    gaps: [
      { item: 'market-data', state: 'unreadable' },
      { item: 'time', state: 'source-empty' }
    ]
  }, 'zh-CN')
  for (const forbidden of ['读数', '来源', '快照', '证据', '字段', '读不出来', '未提供']) {
    expect(paragraphs.change, forbidden).not.toContain(forbidden)
    expect(paragraphs.causalChain, forbidden).not.toContain(forbidden)
  }
  // 一句总括，不逐项铺：第二段只有一个句号。
  expect(paragraphs.change.match(/。/g) ?? []).toHaveLength(1)
  // 判不了就不给方向，也不把模型写好的机制段搬上来。
  expect(paragraphs.causalChain).not.toContain('内部机制描述')
})

it('同一时刻被多条读数共用时，不把没引用的那条当成「正文写了它的时刻」（2026-12-09）', () => {
  // 声明用同一 observedAt 的两条事实：一条被引用、一条没有。正文里的时刻只能对到被引用的那条，
  // 「快照里任何事实的时刻出现就必须被引用」这条改法会在这种快照上必红（同一次采样的读数常共享时刻）。
  const result = validate(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    // 两条 check 引的都是 fact-A（同一时刻），fact-B 没被引用——旧判据会因为它也带这个时刻而误杀。
    checks[1] = { ...checks[1]!, evidenceRef: e('ev-E'), statement: `指数 ${'-1.20%'}，截至 ${time('fact-E')}。` }
  })
  expect(result.ok).toBe(true)
})

it('按事件发生时间的原文表述放行，空表述按形状拒收（2026-12-07）', () => {
  // 正文写明时点：给原文表述（可选换算时刻）就通过——代码只校验「有表述」，不去替模型换算。
  const withTime = validate(output => {
    ;(output.what as Record<string, unknown>).eventTime = { text: '据称在本周四', instant: '2026-11-20T13:30:00.000Z' }
  })
  expect(withTime.ok).toBe(true)
  // 给了键但表述为空：形状错，不许当成「没写」。
  const emptyText = validate(output => {
    ;(output.what as Record<string, unknown>).eventTime = { text: '   ' }
  })
  expect(emptyText.ok).toBe(false)
  expect(emptyText.ok === false ? emptyText.rule : undefined).toBe('news-shape:what')
})

function validate(mutate: (output: Record<string, unknown>) => void = () => undefined) {
  const output = baseOutput()
  mutate(output)
  return validateNewsInterpretation(JSON.stringify(output), snapshot, context)
}

function ruleOf(mutate: (output: Record<string, unknown>) => void): string {
  const result = validate(mutate)
  if (result.ok) throw new Error('expected a rejection')
  return result.rule ?? ''
}

/** 「记录 + 照发」的项：内容对不上时不再拦稿（用户 2026-12-09），但必须留下一条记录。 */
function uncheckedOf(mutate: (output: Record<string, unknown>) => void): readonly string[] {
  const result = validate(mutate)
  if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
  return result.unchecked.map(note => note.rule)
}

it('asks for as many checks as the evidence supports, not a fixed two', async () => {
  // 2026-12-09 拍板：题面从「至少两条」改成「有几条写几条」——逼它凑第二条才是造假。
  const { buildNewsAnalysisMessages } = await import('@capabilities/intelligence')
  const messages = buildNewsAnalysisMessages({ facts: [], evidenceRefs: [], asOf: '2026-12-09T00:00:00.000Z' } as never, [], undefined, { timeZone: 'UTC' })
  // 题面里那句必须还在：改成「至少两条」就红。
  expect(messages.map(message => String(message.content)).join('\n')).toContain('有几条写几条')
})

it('accepts a well-formed reading and maps it onto the three paragraphs', () => {
  const result = validate()
  if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
  expect(result.paragraphs.summary).toBe('据报道，某公司宣布裁员。这会压低风险偏好，对 BTC 偏空。')
  expect(result.paragraphs.change).toContain(time('fact-A'))
  expect(result.paragraphs.causalChain).toContain('短期偏空')
  // 每段的映射来源就是内部字段：第二段 = checks 的 statement，换一个字段就换一段。
  expect(toSummaryParagraphs(result.value)).toEqual(result.paragraphs)
})

it('rejects a missing first paragraph, a bad stance and a missing news citation', () => {
  // 2026-12-09 拍板：缺件只让首段短一点，照发 + 记录。
  expect(uncheckedOf(output => { (output.what as Record<string, string>).actor = '  ' })).toContain(newsInterpretationRules.whatMissing)
  expect(ruleOf(output => { (output.what as Record<string, string>).stance = 'mixed' })).toBe(newsInterpretationRules.stanceInvalid)
  // 2026-12-09：内容对不上**不再判失败**，只记录（照发）。把 failMissing 加回去这条就红。
  expect(uncheckedOf(output => { (output.what as Record<string, string>).evidenceRef = e('ev-A') }))
    .toContain(newsInterpretationRules.citationMissing)
})

it('records, instead of rejecting, short lists, non-market readings and unknown or duplicated checks', () => {
  // 只有一条读数：照发 + 记录（逼它凑第二条才是造假）。
  expect(uncheckedOf(output => { (output.reading as { checks: unknown[] }).checks = [(output.reading as { checks: unknown[] }).checks[0]] }))
    .toContain(newsInterpretationRules.checksTooFew)
  // 新闻舆情不是市场读数：**记录 + 照发**（2026-12-15：内容判断不再挡发布）。
  expect(uncheckedOf(output => { ((output.reading as { checks: Array<{ evidenceRef: string }> }).checks[0]).evidenceRef = e('news:item-1') }))
    .toContain(newsInterpretationRules.checkNotMarket)
  // 快照里没有的 evidence 引用：**丢掉那一条读数**、记录、正文照发，并留 droppedReadings 供对账。
  const dropped = validate(output => { ((output.reading as { checks: Array<{ evidenceRef: string }> }).checks[0]).evidenceRef = 'e999' })
  if (!dropped.ok) throw new Error(`expected ok, got ${dropped.rule}`)
  expect(dropped.droppedReadings.map(entry => entry.evidenceRefId)).toEqual(['e999'])
  expect(dropped.value.reading.checks.map(check => check.evidenceRefId)).not.toContain('e999')
  expect(dropped.unchecked.map(note => note.rule)).toContain(newsInterpretationRules.checkNotInSnapshot)
  // 同一条读数写两遍充数：同样**记录 + 照发**。
  expect(uncheckedOf(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    checks[1] = { ...checks[0]!, statement: checks[1]!.statement! }
  })).toContain(newsInterpretationRules.checkDuplicated)
})

it('rejects a contradiction flag and a verdict that disagree with the effects', () => {
  // 三条都改成「记录 + 照发」（用户 2026-12-09：不做内容判断挡发布）。
  expect(uncheckedOf(output => { ((output.reading as { checks: Array<Record<string, string>> }).checks[1]!).effect = 'contradicts' }))
    .toContain(newsInterpretationRules.contradictionMismatch)
  expect(uncheckedOf(output => { ((output.reading as { checks: Array<Record<string, string>> }).checks[1]!).effect = 'contradicts'; (output.reading as { contradiction: boolean }).contradiction = true; (output.reading as { verdict: string }).verdict = 'unrelated' }))
    .toContain(newsInterpretationRules.verdictMismatch)
  expect(uncheckedOf(output => { (output.reading as { verdict: string }).verdict = 'contradicts' }))
    .toContain(newsInterpretationRules.verdictMismatch)
})

it('rejects a watch target or an invalidation the snapshot cannot resolve', () => {
  // 2026-12-09：指向不到具体事实不再拦稿，只记录。
  expect(uncheckedOf(output => { ((output.outlook as { watchFor: Array<Record<string, string>> }).watchFor[0]!).ref = 'f999' }))
    .toContain(newsInterpretationRules.watchUnresolvable)
  expect(uncheckedOf(output => { ((output.outlook as { watchFor: Array<Record<string, string>> }).watchFor[0]!).refKind = 'calendar' }))
    .toContain(newsInterpretationRules.watchUnresolvable)
  expect(uncheckedOf(output => { (output.outlook as { invalidation: Record<string, string> }).invalidation.factRef = 'f999' }))
    .toContain(newsInterpretationRules.invalidationUnresolvable)
  expect(uncheckedOf(output => { (output.outlook as { invalidation: Record<string, string> }).invalidation = { refKind: 'instant', at: '2026-11-17T13:00:00.000Z' } }))
    .toContain(newsInterpretationRules.invalidationUnresolvable)
})

it('does not judge a reading sentence by whether it repeats the fact’s instant (2026-12-09)', () => {
  // 用户同日立的团队原则：不许用固定规则卡 AI 的正文。「正文必须包含这个时刻串」正是被点名的一类。
  // 这三条原来都断言「缺串 → 拒」，现在全部必须**放行**；万一有人把这条闸加回来，这里先红。
  expect(validate(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    checks[1] = { ...checks[1]!, statement: '资金费率 0.01%，读数偏弱。' }
  }).ok).toBe(true)
  expect(validate(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    checks[0] = { ...checks[0]!, statement: `ETF 净流出 -2.92%，截至 ${time('fact-A').replace(' GMT+8', '')}。` }
  }).ok).toBe(true)
  // 两条事实同一时刻、只引一条：过去会被误杀，现在也必须放行。
  expect(validate(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    checks[1] = { evidenceRef: e('ev-E'), effect: 'supports', statement: `指数 -1.20%，截至 ${time('fact-E')}。` }
  }).ok).toBe(true)
})

it('records a percentage that has no snapshot source, and still publishes', () => {
  expect(uncheckedOf(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    checks[0] = { ...checks[0]!, statement: `ETF 净流出 ${'-9.99%'}，截至 ${time('fact-A')}。` }
  })).toContain(newsInterpretationRules.numberNotInSnapshot)
})

it('turns gaps into one reader sentence plus “no call yet”, and writes no direction', () => {
  const result = validate(output => {
    (output.gaps as unknown[]) = [{ item: 'amount', state: 'not-yet', note: '原文没给金额，等后续披露才能判断。' }]
  })
  if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
  // 产品口径（2026-12-08 改）：判不了时第二段只给**一句人话总括**，细节留给结构化记录；
  // 第三段说「先不下判断 + 等什么」，不写方向。逐项铺「金额尚未公布」那种内部话已废弃。
  expect(result.paragraphs.change).toBe('这次能核对的数据不全，先不给方向，判断的可信度偏低。')
  expect(result.paragraphs.causalChain).toBe('先不下判断；等数据齐了再看。')
  expect(result.paragraphs.causalChain).not.toContain('偏空')
  expect(result.paragraphs.causalChain).not.toContain('短期偏空')
  // 缺口句里没有读数时刻：时刻那条在有 gaps 时不适用（第二段不是读数段）。
  expect(result.paragraphs.change).not.toContain(time('fact-A'))
})

it('accepts a fact handle in checks[].evidenceRef, not only an evidence handle', () => {
  // 提示词原话允许 checks[].evidenceRef 填「e2、f3」两种句柄；下游按 evidenceRefId 找读数。
  // 只按 e 句柄解析时，合法的 f 句柄会被判成「引用不在快照里」（2026-12-02 右键解读从未成功，
  // 失败 detail 就是 f1）。
  const result = validate(output => {
    const checks = (output.reading as { checks: Array<Record<string, string>> }).checks
    checks[0] = { ...checks[0]!, evidenceRef: f('fact-A') }
    checks[1] = { ...checks[1]!, evidenceRef: f('fact-B') }
  })
  if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
})

it('prefixes the generated identity line to the first paragraph', () => {
  // 第一段必须原样以身份行开头（2026-12-02 架构师 §1）：校验算一次、发布用同一份。
  const withTitle = {
    ...(snapshot as unknown as Record<string, unknown>),
    facts: facts.map(item => item.factId === 'triggered-news:item-1'
      ? { ...item, subjectLabel: '某公司宣布裁员', publishedAt: asOf }
      : item)
  }
  const result = validateNewsInterpretation(JSON.stringify(baseOutput()), withTitle as never, context)
  if (!result.ok) throw new Error(`expected ok, got ${result.rule}`)
  expect(result.identityLine).toBeDefined()
  expect(result.paragraphs.summary.startsWith(result.identityLine!)).toBe(true)
  expect(result.paragraphs.summary.length).toBeGreaterThan(result.identityLine!.length)
})
