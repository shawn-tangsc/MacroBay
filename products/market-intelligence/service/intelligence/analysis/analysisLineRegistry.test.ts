import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type {
  AnalysisRun, EvidenceSnapshot, EventGroup
} from '@capabilities/briefing/browser'
import type { ValidatedAnalysisModelOutput } from './analysisOutputValidator'
import type { NewsInterpretationBody } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisRunService } from './analysisLineRegistry'
import { lineFor } from './analysisLineRegistry'
import { toSummaryParagraphs } from '@capabilities/intelligence'
import { analysisConclusionPushPolicy } from './analysisConclusionPush'
import { sourceAgentIdOfRun } from './marketAnalysisLine'
import { marketAnalysisLine } from './marketAnalysisLine'
import { createMarketAnalysisRepository } from '../store/marketAnalysisRepository'

const asOf = '2026-09-25T08:30:00.000Z'
const later = '2026-09-25T08:31:00.000Z'
const itemId = 'item-rss:guid:news-1'

const facts = [{
  factId: 'fact-A', domain: 'macro' as const, subject: 'US CPI', metric: 'actual', value: '3.2', unit: 'percent',
  sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
  confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-A'
}]
const evidenceRefs = [{
  evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId, occurredAt: asOf,
  publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
  excerptHash: createHash('sha256').update('ev-A').digest('hex')
}]
const trigger = { source: 'intelligence-item' as const, itemId, factId: 'triggered-news:item-1', evidenceRefId: 'ev-A' }

function snapshot(withTrigger = false): EvidenceSnapshot {
  const allFacts = withTrigger
    ? [{ ...facts[0]!, factId: 'triggered-news:item-1', metric: 'news-sentiment', subject: 'BTC', value: 'bearish · strength 3/5｜title｜quote' }]
    : facts
  return {
    id: 'mi-es-1', schemaVersion: withTrigger ? 3 : 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts: allFacts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts: allFacts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf }], createdAt: asOf,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    ...(withTrigger ? { trigger } : {})
  }
}

const group: EventGroup = {
  id: 'mi-eg-1', schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: `US.CPI|mi-eg-1`,
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-25T09:00:00.000Z',
  eventRefs: [itemId], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
  supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
}

const output: ValidatedAnalysisModelOutput = {
  conclusion: {
    direction: 'bullish', summary: '结论一句。', change: '这次变化两条读数。', causalChain: '起因 → 中间变量 → 方向 → 条件。',
    conditions: ['条件'], macro: null, evidenceStrength: null, dataGaps: []
  },
  knownFacts: [{ factId: 'fact-A', statement: 'actual=3.2', evidenceRefIds: ['ev-A'] }],
  transmissionHypotheses: [],
  marketReaction: [{ statement: 'BTC 上涨', factIds: ['fact-A'], evidenceRefIds: ['ev-A'] }],
  supportingEvidence: [{ statement: '官方数据', evidenceRefId: 'ev-A' }],
  counterEvidence: [],
  scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '震荡', conditions: ['守住支撑'], invalidation: '跌破支撑', status: 'pending' }],
  directions: [
    { horizon: 'short', direction: 'bullish', rationale: '资金转正。', confidence: 'medium', evidenceRefIds: ['ev-A'] },
    { horizon: 'medium', direction: 'range', rationale: '中期缺方向。', confidence: 'low', evidenceRefIds: ['ev-A'] },
    { horizon: 'long', direction: 'undecided', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: ['ev-A'] }
  ],
  nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-A']
}

const newsBody: NewsInterpretationBody = {
  analysisKind: 'news', schemaVersion: 1,
  what: {
    evidenceRefId: 'ev-A', actor: '据报道，', action: '某公司宣布裁员。',
    whyRelated: '这会压低风险偏好，对 BTC 偏空。', stance: 'bearish'
  },
  reading: {
    checks: [
      { evidenceRefId: 'ev-A', effect: 'supports', statement: 'ETF 净流出，截至 2026-09-25 16:30 GMT+8。' },
      { evidenceRefId: 'ev-A', effect: 'supports', statement: '资金面同样偏弱，截至 2026-09-25 16:30 GMT+8。' }
    ],
    contradiction: false, verdict: 'supports'
  },
  outlook: {
    // 传导与作废条件分成两格（2026-12-12）：第四段只印 invalidationText，方向不进正文。
    direction: 'bearish', mechanism: '新闻压低风险偏好，短期对 BTC 偏空。',
    invalidationText: '若资金流转正、风险偏好回升，这个看法就不成立。',
    watchFor: [{ refKind: 'fact', ref: 'fact-A' }], invalidation: { refKind: 'fact', factId: 'fact-A' }
  },
  gaps: []
}

function claimedRun(
  repository: ReturnType<typeof createMarketAnalysisRepository>,
  analysisKind: 'market' | 'news',
  id = `mi-ar-${analysisKind}`,
  analysisPhase: 'initial' | 'correction' = 'initial'
): AnalysisRun {
  const service = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => id })
  const run = service.enqueue({
    analysisKind, eventGroupId: group.id, snapshotId: snapshot().id, snapshotHash: snapshot().snapshotHash,
    analysisPhase, triggerKey: analysisKind === 'news' ? 'news.manual' : 'signal.sentiment.rule'
  }).run
  expect(repository.claimRun(run.id, later)).toBe(true)
  return run
}

it('keeps the trigger contract out of the market line and in the news line', () => {
  const triggered = snapshot(true)
  const market = lineFor('market').buildMessages(triggered, [], undefined, { timeZone: 'UTC', proseLanguage: 'zh-CN' })
  const marketSystem = market.find(message => message.role === 'system')!.content
  const marketUser = JSON.parse(market.find(message => message.role === 'user')!.content) as Record<string, unknown>
  // 断在产出上：市场线即使拿到带 trigger 的快照，也没有触发段、没有 trigger 注入。
  expect(marketSystem).not.toContain('本次运行由**一条新闻**触发')
  expect(marketSystem).not.toContain('trigger.fact')
  expect(marketSystem).not.toContain('conclusion.newsImpact')
  expect(marketSystem).not.toContain('来源归属要自然')
  expect(marketUser.trigger).toBeUndefined()

  const news = lineFor('news').buildMessages(triggered, [], undefined, { timeZone: 'UTC', proseLanguage: 'zh-CN' })
  const newsSystem = news.find(message => message.role === 'system')!.content
  const newsUser = JSON.parse(news.find(message => message.role === 'user')!.content) as Record<string, unknown>
  // 新闻线走自己的契约：三段由 what/reading/outlook 承载，触发新闻单独作为 news 段给出。
  expect(newsSystem).toContain('三段各管一件事，顺序由字段承载')
  expect(newsSystem).toContain('每条 check 的 `statement` 必须逐字包含该事实的 `observedAtText`')
  expect(newsUser.news).toMatchObject({ subject: 'BTC' })
  expect(newsUser.marketFactRefs).toBeInstanceOf(Array)
})

it('writes the line’s own prompt and skill versions onto the run row', () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const market = claimedRun(repository, 'market', 'mi-ar-market').id
    const news = claimedRun(repository, 'news', 'mi-ar-news').id
    expect(repository.getRun(market)).toMatchObject({ analysisKind: 'market', promptVersion: 'market-analysis-v3', skillVersion: 'market-analysis-v1' })
    expect(repository.getRun(news)).toMatchObject({ analysisKind: 'news', promptVersion: 'news-analysis-v5', skillVersion: 'news-analysis-v1' })
  } finally {
    repository.close()
  }
})

it('records the news line’s push outcome, including a named skip when the notifier is not wired', async () => {
  // 2026-12-09：新闻线原来在 `notifyAnalysisConclusion === undefined` 时**静默 return**，
  // 于是「没推」在库里、日志里都查不到。现在与市场线同一个码（wiring / notifier-not-wired），
  // 并且落一行推送结局（同一条表）。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news')
    const logPushDiagnostic = vi.fn()
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-1',
      logPushDiagnostic
    })
    expect(logPushDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
      marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'wiring', reason: 'notifier-not-wired'
    }))
    expect(repository.readPushOutcome(run.id)).toMatchObject({ state: 'skipped', reason: 'notifier-not-wired' })
  } finally {
    repository.close()
  }
})

it('records a merged news submission as skipped, not pushed', async () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news')
    // 线的入参约定是 notifier 的**结局**（`{state, reason}`），平台原始 kind 在 notifier 里已被翻译。
    const notifyAnalysisConclusion = vi.fn(async () => ({ state: 'skipped' as const, reason: 'daily-limit-reached' }))
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-1',
      notifyAnalysisConclusion
    })
    // 折进旧记录 = 手机上什么都没收到，账上不许写 pushed。
    expect(repository.readPushOutcome(run.id)).toMatchObject({ state: 'skipped', reason: 'daily-limit-reached' })
  } finally {
    repository.close()
  }
})

it('keeps the news line’s record out of the market surfaces', async () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news')
    const notifyAnalysisConclusion = vi.fn(async () => undefined)
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-1',
      notifyAnalysisConclusion
    })

    const summary = repository.getSummaryForRun(run.id)
    expect(summary).toMatchObject({ analysisKind: 'news', eventGroupId: group.id, version: 1 })
    expect(repository.getRun(run.id)?.status).toBe('succeeded')
    // 不写预测、不挂组当前结论——这两件是「市场面」的东西，新闻线仍不碰。
    expect(repository.listPredictions(summary!.id)).toEqual([])
    expect(repository.getEventGroup(group.id)?.currentSummaryId).toBeNull()
    // 但时间轴要写（用户 2026-12-07：读者得在十二生肖殿看到申猴干了活），推送也要发。
    expect(repository.listTimeline({ eventGroupId: group.id }).items).toHaveLength(1)
    expect(notifyAnalysisConclusion).toHaveBeenCalledTimes(1)

    // 同一条新闻的第二次解读：版本按行递增，不撞 (event_group_id, version) 唯一键。
    const second = claimedRun(repository, 'news', 'mi-ar-news-2', 'correction')
    await lineFor('news').persist(second, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-2',
      notifyAnalysisConclusion
    })
    expect(repository.getSummaryForRun(second.id)?.version).toBe(2)
  } finally {
    repository.close()
  }
})

/**
 * 2026-12-11：当天 25 条新闻分析死在 `analysis-storage-failed`，明细码却是「段落是空的」。
 * 「写库失败」与「没有内容可写」必须分开说：哪一段是空串，失败原因就点名哪一段——
 * 混成 storage-failed 会把排查引向数据库（那一轮就是这么被带偏的）。
 */
it('names the empty news paragraph instead of calling it a storage failure', async () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news')
    await expect(lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-1',
      paragraphs: { summary: '发生了什么。', change: '   ', causalChain: '看不出方向。' }
    })).rejects.toThrow('news-no-output:change')
  } finally {
    repository.close()
  }
})

it('lets the market line write predictions, the timeline and the group pointer', async () => {  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'market')
    await marketAnalysisLine.persist(run, output, { repository, snapshot: snapshot(), now: later, idFactory: () => 'mi-as-1' })

    const summary = repository.getSummaryForRun(run.id)!
    expect(summary).toMatchObject({ analysisKind: 'market', version: 1 })
    expect(repository.listPredictions(summary.id)).toHaveLength(1)
    expect(repository.listTimeline({ eventGroupId: group.id }).items).toHaveLength(1)
    expect(repository.getEventGroup(group.id)?.currentSummaryId).toBe(summary.id)
  } finally {
    repository.close()
  }
})

/**
 * 同一个组连续两次修正，版本号不许撞。
 *
 * 2026-11-29 用户点「重新生成」失败的真因：修正写的摘要**不推进组指针**（首屏只由首次分析推进），
 * 而市场线原来按「指针那一版的 +1」算版本。于是有过一次修正的组，下一次修正算出的版本号正好是
 * 上一份修正用过的号，撞 `unique(event_group_id, version)`，整份作废成 `analysis-storage-failed`——
 * 界面上只说「最近一次解析失败」，点几次都一样。
 */
it('gives two corrections in a row distinct versions instead of colliding on the version index', async () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  /**
   * 三次运行各用一份**不同时刻**的快照：幂等键含快照哈希，同一份快照的第二次修正会被判成同一次
   * 运行（那是另一条正确行为），这里要验的是版本号，所以让三次各不相同。
   */
  const snapshotAt = (iso: string): EvidenceSnapshot => ({
    ...snapshot(), id: `mi-es-${iso.slice(11, 19)}`, asOf: iso, dataCutoff: iso,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf: iso, dataCutoff: iso,
      facts, missingDomains: [], caveats: [], evidenceRefs })
  })
  const claim = (id: string, at: string, phase: 'initial' | 'correction'): AnalysisRun => {
    const snap = snapshotAt(at)
    repository.appendSnapshot(snap)
    const service = createAnalysisRunService({ repository, now: () => at, idFactory: () => id })
    const run = service.enqueue({ analysisKind: 'market', eventGroupId: group.id, snapshotId: snap.id,
      snapshotHash: snap.snapshotHash, analysisPhase: phase, triggerKey: 'manual.refresh' }).run
    expect(repository.claimRun(run.id, at)).toBe(true)
    return run
  }
  try {
    repository.appendEventGroup(group)
    const first = claim('mi-ar-first', '2026-09-25T08:30:00.000Z', 'initial')
    await marketAnalysisLine.persist(first, output, { repository, snapshot: snapshotAt('2026-09-25T08:30:00.000Z'),
      now: later, idFactory: () => 'mi-as-first' })
    const firstSummary = repository.getSummaryForRun(first.id)!
    expect(firstSummary.version).toBe(1)
    // 首次分析推进组指针；之后的修正不推进它。
    expect(repository.getEventGroup(group.id)?.currentSummaryId).toBe(firstSummary.id)

    const second = claim('mi-ar-second', '2026-09-25T08:40:00.000Z', 'correction')
    await marketAnalysisLine.persist(second, output, { repository, snapshot: snapshotAt('2026-09-25T08:40:00.000Z'),
      now: later, idFactory: () => 'mi-as-second' })
    expect(repository.getSummaryForRun(second.id)?.version).toBe(2)
    // 修正不改指针：这正是旧算法算错版本号的前提。
    expect(repository.getEventGroup(group.id)?.currentSummaryId).toBe(firstSummary.id)

    // 第二次修正：旧算法在这里算出版本 2（已被占用）→ UNIQUE 冲突；新算法必须给出 3。
    const third = claim('mi-ar-third', '2026-09-25T08:50:00.000Z', 'correction')
    await marketAnalysisLine.persist(third, output, { repository, snapshot: snapshotAt('2026-09-25T08:50:00.000Z'),
      now: later, idFactory: () => 'mi-as-third' })
    expect(repository.getSummaryForRun(third.id)?.version).toBe(3)
    expect(repository.getEventGroup(group.id)?.currentSummaryId).toBe(firstSummary.id)
  } finally {
    repository.close()
  }
})

it('pushes a signal-triggered news interpretation through the same notifier', async () => {
  // 2026-12-01 第 5 笔：舆情强档的结论以前一条都不推——新闻线落库后根本没接推送（只有市场线接了）。
  // 现在走同一个构造器与 notifier；原因码 `signal-high-triggered` 本来就在达门槛表里，不新增码。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news', 'mi-ar-news-signal')
    repository.appendTriggerLedger({
      id: 'mi-ledger-news', eventGroupId: group.id, triggerKey: run.triggerKey, changeHash: 'story:2026-12-01:item-1',
      decision: 'queued', reasonCode: 'signal-high-triggered', snapshotHash: snapshot().snapshotHash,
      analysisRunId: run.id, createdAt: asOf
    })
    const notifyAnalysisConclusion = vi.fn(async (_notice: Record<string, unknown>) => undefined)
    // 身份行由校验算出、随结果流下来；这里显式给一句，用来区分「推的是新闻线自己那句」还是
    // 「另一条线的 summary」。
    const identityLine = '【中】Jensen Huang to Face Another Classified Congressional Questioning｜Binance Square · 12-07 10:16'
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-news',
      identityLine, notifyAnalysisConclusion
    })
    expect(notifyAnalysisConclusion).toHaveBeenCalledTimes(1)
    const notice = notifyAnalysisConclusion.mock.calls[0]![0] as Record<string, unknown>
    expect(notice).toMatchObject({
      runId: run.id,
      triggerKey: run.triggerKey,
      bucket: group.id,
      conclusionDirection: 'bearish'
    })
    // 推送正文取的是**新闻线自己的**第一段（身份行 + what 三句），不是市场线的 `conclusion.summary`：
    // 用户 2026-12-07 要「自动也按新闻解读」，读者在手机上看到的形状必须跟着换。
    const paragraphs = toSummaryParagraphs(newsBody, 'zh-CN')
    // 身份行与正文之间是稳定分隔（`withNewsIdentityLine` 的 `\n\n`），不是裸拼：
    // 裸拼会把「12-07 10:16」和「据报道」粘成一句，读者读成一个时间 + 一句话。
    expect(notice.summary).toBe(`${identityLine}\n\n${paragraphs.summary}`)
    expect(notice.summary).not.toContain('结论一句。')
    // 素材 id 在**正文第一行**（用户 2026-12-14）：巳蛇复制转发时第一眼就能拿到。
    // 取的是判读记录自己的 itemId（快照触发指针），不是别处推出来的、也不是尾号。
    const itemId = snapshot(true).trigger!.itemId
    const bodyByLanguage = notice.bodyByLanguage as Record<string, string>
    // 裸 id，不带「素材 id：」前缀；标题由平台给，正文第一个非空行就是它。
    expect(bodyByLanguage['zh-CN']!.split('\n')[0]).toBe(itemId)
    expect(bodyByLanguage['en-US']!.split('\n')[0]).toBe(itemId)
    // 只出现一次：末尾不再由 reasonSuffix 拼一遍。
    expect(bodyByLanguage['zh-CN']!.split(itemId)).toHaveLength(2)
    expect(bodyByLanguage['zh-CN']).not.toContain('素材 id')
    expect(notice.reasonSuffixByLanguage).toBeUndefined()
  } finally {
    repository.close()
  }
})

it('时间轴标题写那条新闻，推送带上原文链接（2026-12-07 真机两处都错）', async () => {
  // 真机：殿里那条的标题是市场线模板「市场分析已生成」，推送正文里没有原文链接——
  // 读者既看不出这是哪条新闻，也没法点开核对原话。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    const newsTitle = 'Qantas Wins Court Approval for A$105 Million COVID-Era Flight Refund Settlement'
    const newsUrl = 'https://www.binance.com/en/square/post/396159281387645'
    const triggered = snapshot(true)
    const facts = [{ ...triggered.facts[0]!, subjectLabel: newsTitle, sourceUrl: newsUrl }]
    // 快照哈希是对着事实算的：换了事实必须一起重算，否则仓库当场判 `analysis-snapshot-invalid`。
    const withNews = {
      ...triggered, facts,
      snapshotHash: buildAnalysisSnapshotHash({
        profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts,
        missingDomains: [], caveats: [], evidenceRefs
      })
    } as typeof triggered
    repository.appendSnapshot(withNews)
    // 运行要指着我刚写进去的那份快照（哈希变了，`claimedRun` 默认那份会对不上）。
    const run = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-news-title' }).enqueue({
      analysisKind: 'news', moduleId: 'news-sentiment', eventGroupId: group.id,
      snapshotId: withNews.id, snapshotHash: withNews.snapshotHash, analysisPhase: 'initial', triggerKey: 'news.manual'
    }).run
    expect(repository.claimRun(run.id, later)).toBe(true)
    const notifyAnalysisConclusion = vi.fn(async (_notice: Record<string, unknown>) => undefined)
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: withNews, now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-news-title', notifyAnalysisConclusion
    })
    const entry = repository.listTimeline({ eventGroupId: group.id }).items[0]!
    // 行标题＝那条新闻的标题，不再是市场线模板。
    expect(entry.safeTitle).toBe(newsTitle)
    expect(entry.safeTitle).not.toBe('市场分析已生成')
    // 推送正文按五段模板渲：第一行固定文案、第二行真实时刻 + 来源，链接在最后一段。
    const notice = notifyAnalysisConclusion.mock.calls[0]![0] as { bodyByLanguage?: Record<string, string> }
    const push = notice.bodyByLanguage?.['zh-CN'] ?? ''
    expect(push).toContain(newsUrl)
    expect(push).toContain('原文链接')
    // 不再是旧拼法（身份行前置那一套）。
    expect(push).not.toContain('【中】')
    // 英文那一份不泄漏中文。
    expect(notice.bodyByLanguage?.['en-US'] ?? '').not.toContain('刚刚收到消息')
  } finally {
    repository.close()
  }
})

it('快照里没有原文链接时不编一个：标题回落线名，推送不带链接', async () => {
  // 「取不到」不许画成「有」：没有链接就不传，构造器那边也就不会印空括号。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news', 'mi-ar-news-nolink')
    const notifyAnalysisConclusion = vi.fn(async (_notice: Record<string, unknown>) => undefined)
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-news-nolink', notifyAnalysisConclusion
    })
    const entry = repository.listTimeline({ eventGroupId: group.id }).items[0]!
    // 触发事实没有 subjectLabel 时不给假标题，但也不能留空——空标题会让整行被判不可读。
    expect(entry.safeTitle).toBe('舆情解读')
    expect(notifyAnalysisConclusion.mock.calls[0]![0]).not.toHaveProperty('sourceUrl')
  } finally {
    repository.close()
  }
})

it('推送来源写人话：`binance-square-news` 必须显示成展示名，绝不印内部 id（用户 2026-12-08 截图）', async () => {
  // 截图上第二行是 `新闻未写明事件发生时间 · binance-square-news`：读者既看不懂那个 id，
  // 也违反了「内部 slug 不上屏」。来源名从注册表取（与新闻列表同一个出处），查不到就不传。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    const triggered = snapshot(true)
    const facts = [{ ...triggered.facts[0]!, sourceId: 'binance-square-news', sourceLabel: 'binance-square-news' }]
    const withSource = {
      ...triggered, facts,
      snapshotHash: buildAnalysisSnapshotHash({
        profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts,
        missingDomains: [], caveats: [], evidenceRefs
      })
    } as typeof triggered
    repository.appendSnapshot(withSource)
    const run = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-news-src' }).enqueue({
      analysisKind: 'news', moduleId: 'news-sentiment', eventGroupId: group.id,
      snapshotId: withSource.id, snapshotHash: withSource.snapshotHash, analysisPhase: 'initial', triggerKey: 'news.manual'
    }).run
    expect(repository.claimRun(run.id, later)).toBe(true)
    const notifyAnalysisConclusion = vi.fn(async (_notice: Record<string, unknown>) => undefined)
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: withSource, now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-news-src',
      timeZone: 'UTC', proseLanguage: 'zh-CN', notifyAnalysisConclusion
    })
    const notice = notifyAnalysisConclusion.mock.calls[0]![0] as { bodyByLanguage?: Record<string, string> }
    const push = notice.bodyByLanguage?.['zh-CN'] ?? ''
    // 展示名来自注册表；中文界面读中文短名（2026-12-11 用户截图：推送里不该是英文名）。
    expect(push).toContain('币安广场')
    // 内部 id 一个字符都不许上屏。
    expect(push).not.toContain('binance-square-news')
  } finally {
    repository.close()
  }
})

it('素材写成功之后才请求到达提醒，并带上这一条的身份（2026-12-19 行为修复）', async () => {
  // 到达提醒原来是「评分落库」触发，但量级早已改由申猴第一问打分、`record.impactGrade` 没有写入点，
  // 所以恒不触发。现在触发点移到素材写成功之后；读口与提交都在装配侧，这里只钉「写成功才调、参数对」。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    const triggered = snapshot(true)
    const headline = '某条新闻标题'
    const facts = [{ ...triggered.facts[0]!, subjectLabel: headline, sourceId: 'binance-square-news' }]
    const withNews = {
      ...triggered, facts,
      snapshotHash: buildAnalysisSnapshotHash({
        profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts,
        missingDomains: [], caveats: [], evidenceRefs
      })
    } as typeof triggered
    repository.appendSnapshot(withNews)
    const run = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-news-arrival' }).enqueue({
      analysisKind: 'news', moduleId: 'news-sentiment', eventGroupId: group.id,
      snapshotId: withNews.id, snapshotHash: withNews.snapshotHash, analysisPhase: 'initial', triggerKey: 'news.manual'
    }).run
    expect(repository.claimRun(run.id, later)).toBe(true)
    const order: string[] = []
    const recordNewsMaterials = vi.fn(() => { order.push('materials'); return true })
    const notifyNewsArrivalFromMaterials = vi.fn(async (_input: Record<string, unknown>) => {
      order.push('notice')
    })
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: withNews, now: later, idFactory: () => 'mi-as-news-arrival',
      timeZone: 'UTC', proseLanguage: 'zh-CN',
      recordNewsMaterials, notifyNewsArrivalFromMaterials
    })

    expect(recordNewsMaterials).toHaveBeenCalledTimes(1)
    expect(notifyNewsArrivalFromMaterials).toHaveBeenCalledTimes(1)
    // 读口拿的是**写下去之后**才有的素材，所以顺序必须是先写后提醒。
    expect(order).toEqual(['materials', 'notice'])
    expect(notifyNewsArrivalFromMaterials).toHaveBeenCalledWith({
      itemId,
      headline,
      sourceName: '币安广场',
      publishedAt: asOf,
      timeZone: 'UTC',
      now: later
    })
  } finally {
    repository.close()
  }
})

it('素材写失败就不请求到达提醒（不拿没落库的量级弹）', async () => {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    repository.appendSnapshot(snapshot())
    const run = claimedRun(repository, 'news', 'mi-ar-news-arrival-failed')
    const notifyNewsArrivalFromMaterials = vi.fn(async () => undefined)
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: snapshot(true), now: later, idFactory: () => 'mi-as-news-arrival-failed',
      recordNewsMaterials: () => { throw new Error('disk full') },
      notifyNewsArrivalFromMaterials
    })

    expect(notifyNewsArrivalFromMaterials).not.toHaveBeenCalled()
  } finally {
    repository.close()
  }
})

it('同一 itemId 的第二次判读不再请求到达提醒（只发首次）', async () => {
  // 产品经理 2026-12-19：旧新闻/同一事件组重新判读都不再发；判据由素材写口出「这是不是首次
  // interpretation 侧写入」。这里模拟写口返回 false（此前已写过），提醒侧不能自己改判。
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  try {
    repository.appendEventGroup(group)
    const triggered = snapshot(true)
    const facts = [{ ...triggered.facts[0]!, subjectLabel: '某条新闻标题', sourceId: 'binance-square-news' }]
    const withNews = {
      ...triggered, facts,
      snapshotHash: buildAnalysisSnapshotHash({
        profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts,
        missingDomains: [], caveats: [], evidenceRefs
      })
    } as typeof triggered
    repository.appendSnapshot(withNews)
    const run = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-news-arrival-second' }).enqueue({
      analysisKind: 'news', moduleId: 'news-sentiment', eventGroupId: group.id,
      snapshotId: withNews.id, snapshotHash: withNews.snapshotHash, analysisPhase: 'initial', triggerKey: 'news.manual'
    }).run
    expect(repository.claimRun(run.id, later)).toBe(true)
    const notifyNewsArrivalFromMaterials = vi.fn(async () => undefined)
    await lineFor('news').persist(run, newsBody, {
      repository, snapshot: withNews, now: later, idFactory: () => 'mi-as-news-arrival-second',
      recordNewsMaterials: () => false,
      notifyNewsArrivalFromMaterials
    })

    expect(notifyNewsArrivalFromMaterials).not.toHaveBeenCalled()
  } finally {
    repository.close()
  }
})

it('推送正文就是五段模板：段 1 用事件时间，没写就不说（不印「未写明」）', async () => {
  // 用户 2026-12-08「没说明时间，就不要具体说了」：正文没写事件时间，段 1 不出现任何字样；
  // 写了就按事件时间印——**不许拿发布时间顶**（发布时间在原文链接里）。
  const build = async (body: unknown) => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group)
    const triggered = snapshot(true)
    const facts = [{ ...triggered.facts[0]!, subjectLabel: '某条新闻标题', sourceId: 'binance-square-news' }]
    const withNews = {
      ...triggered, facts,
      snapshotHash: buildAnalysisSnapshotHash({
        profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts,
        missingDomains: [], caveats: [], evidenceRefs
      })
    } as typeof triggered
    repository.appendSnapshot(withNews)
    const run = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => 'mi-ar-news-shape' }).enqueue({
      analysisKind: 'news', moduleId: 'news-sentiment', eventGroupId: group.id,
      snapshotId: withNews.id, snapshotHash: withNews.snapshotHash, analysisPhase: 'initial', triggerKey: 'news.manual'
    }).run
    expect(repository.claimRun(run.id, later)).toBe(true)
    const notifyAnalysisConclusion = vi.fn(async (_notice: Record<string, unknown>) => undefined)
    try {
      await lineFor('news').persist(run, body, {
        repository, snapshot: withNews, now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => 'mi-as-news-shape',
        timeZone: 'UTC', proseLanguage: 'zh-CN', notifyAnalysisConclusion
      })
      const notice = notifyAnalysisConclusion.mock.calls[0]![0] as { bodyByLanguage?: Record<string, string> }
      return notice.bodyByLanguage?.['zh-CN'] ?? ''
    } finally {
      repository.close()
    }
  }

  const withoutEventTime = await build(newsBody)
  // 没有事件时间：不许出现「未写明」这种话，也不许把发布时刻顶上；那一行只剩来源。
  expect(withoutEventTime).not.toContain('未写明')
  expect(withoutEventTime).not.toContain('未提供')
  // 正文第一个非空行是裸素材 id，其后才是「刚刚收到消息：标题」与来源行（标题本身由平台给）。
  const shapeLines = withoutEventTime.split('\n')
  expect(shapeLines[0]).toBe('item-rss:guid:news-1')
  expect(shapeLines[2]).toBe('刚刚收到消息：某条新闻标题')
  expect(shapeLines[3]).toBe('币安广场')
  // 「不发事件时间」管的是段 1 那一行（固定句 + 标题 + 来源）：它不许被发布时刻顶替。
  // 「出处 · 发布」是 2026-12-14 加的独立一段，那一行本来就该有发布时刻。
  expect(shapeLines.slice(0, 4).join('\n')).not.toContain('09-25')
  expect(withoutEventTime).toContain('出处：币安广场 · 发布 2026-09-25 08:30 GMT')
  // 五段标题按口径顺序出现（段 1 在没有时间时整段不出现）。
  const order = ['发生了什么', '影响哪个市场', '什么情况下这个看法会变'].map(title => withoutEventTime.indexOf(title))
  expect(order.every(index => index >= 0)).toBe(true)
  expect([...order].sort((left, right) => left - right)).toEqual(order)

  const withEventTime = await build({
    ...newsBody,
    what: { ...newsBody.what, eventTime: { text: '周五宣布', instant: '2026-09-25T06:00:00.000Z' } }
  })
  // 有事件时间：正文首行是裸素材 id，其后才是固定文案 + 事件时刻（原文表述括在后面），
  // 来源是展示名不是 id。
  expect(withEventTime.startsWith('item-rss:guid:news-1\n\n刚刚收到消息')).toBe(true)
  expect(withEventTime).toContain('周五宣布')
  expect(withEventTime).not.toContain('binance-square-news')
})

it('两个入口同形同去向：自动与读者点各跑一次，线/提示词/校验/去向逐项相同', async () => {
  // 用户 2026-12-07 原话「都统一，怎么还有新闻线和按条的区别」。触发入口只决定**谁发起**，
  // 不许决定产出与去向——这条把两个入口的产物逐项摆在一起比，任一项分叉就红。
  const outcomes: Record<string, unknown>[] = []
  for (const [index, triggerKey] of ['signal.news-sentiment.strong-story', 'news.manual'].entries()) {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      repository.appendEventGroup(group)
      repository.appendSnapshot(snapshot())
      const service = createAnalysisRunService({ repository, now: () => asOf, idFactory: () => `mi-ar-entry-${index}` })
      const run = service.enqueue({
        analysisKind: 'news', moduleId: 'news-sentiment', eventGroupId: group.id,
        snapshotId: snapshot().id, snapshotHash: snapshot().snapshotHash, analysisPhase: 'initial', triggerKey
      }).run
      expect(repository.claimRun(run.id, later)).toBe(true)
      const notifyAnalysisConclusion = vi.fn(async () => undefined)
      await lineFor('news').persist(run, newsBody, {
        repository, snapshot: snapshot(true), now: later, newsPushMagnitudeOf: () => ({ score: 26, magnitude: 7, systemic: true, sensitivity: 'high' as const }), idFactory: () => `mi-as-entry-${index}`,
        identityLine: '【中】某条新闻｜Binance Square · 12-07 11:38', notifyAnalysisConclusion
      })
      const summary = repository.getSummaryForRun(run.id)!
      const entries = repository.listTimeline({ eventGroupId: group.id }).items
      const persisted = repository.getRun(run.id)!
      outcomes.push({
        summaryKind: summary.analysisKind,
        summaryText: summary.conclusion?.summary,
        changeText: summary.conclusion?.change,
        causalChain: summary.conclusion?.causalChain,
        promptVersion: persisted.promptVersion,
        skillVersion: persisted.skillVersion,
        outputSchemaVersion: persisted.outputSchemaVersion,
        timelineKind: entries[0]?.kind,
        timelineStatus: entries[0]?.status,
        timelineCount: entries.length,
        // 作者也读同一处：两个入口的推送署名必须一样（用户：同一个作者）。
        author: sourceAgentIdOfRun(persisted) ?? null,
        pushes: notifyAnalysisConclusion.mock.calls.length
      })
    } finally {
      repository.close()
    }
  }
  expect(outcomes[0]).toEqual(outcomes[1])
  // 顺带把「去向」写成明文：两条都写时间轴、都推一次。这一行是这次口径的唯一判据。
  expect(outcomes[0]).toMatchObject({ timelineCount: 1, pushes: 1, summaryKind: 'news' })
})

/**
 * 不许静默（2026-12-01 用户「AI分析怎么又没推送呢」）：推送那段原来只有一个 `catch {}`，
 * 于是在库里、日志里都查不到「为什么没推」。现在每一种出口各留一行具名痕迹，
 * 而且**有上限**——平台提交队列卡住时，发布流程不许跟着挂死。
 */
describe('the market line never drops a conclusion push silently', () => {
  it('records a named skip when the run has no reason code and its key is not a signal', async () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      repository.appendEventGroup(group)
      repository.appendSnapshot(snapshot())
      // 没有账本行 → 原因码读不到；键不是 signal.* → 回落判据也不成立。
      const run = { ...claimedRun(repository, 'market'), triggerKey: 'unknown.key' }
      const logPushDiagnostic = vi.fn()
      await marketAnalysisLine.persist(run, output, {
        repository, snapshot: snapshot(), now: later, idFactory: () => 'mi-as-1', logPushDiagnostic,
        notifyAnalysisConclusion: vi.fn(async () => undefined)
      })
      expect(logPushDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'eligibility',
        reason: 'no-reason-code:unknown.key'
      }))
    } finally {
      repository.close()
    }
  })

  it('records a named skip when the notification port was never wired', async () => {
    // 2026-12-08：这一段原来整块跳过、什么都不留，「这次为什么没推」查不到。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      repository.appendEventGroup(group)
      repository.appendSnapshot(snapshot())
      const run = claimedRun(repository, 'market')
      const logPushDiagnostic = vi.fn()
      await marketAnalysisLine.persist(run, output, {
        repository, snapshot: snapshot(), now: later, idFactory: () => 'mi-as-1', logPushDiagnostic
      })
      expect(logPushDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: run.id, stage: 'wiring', reason: 'notifier-not-wired'
      }))
    } finally {
      repository.close()
    }
  })

  it('records the error when the notifier throws, and still publishes', async () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      repository.appendEventGroup(group)
      repository.appendSnapshot(snapshot())
      const run = claimedRun(repository, 'market')
      const logPushDiagnostic = vi.fn()
      await expect(marketAnalysisLine.persist(run, output, {
        repository, snapshot: snapshot(), now: later, idFactory: () => 'mi-as-1', logPushDiagnostic,
        notifyAnalysisConclusion: vi.fn(async () => { throw new Error('submit-boom') })
      })).resolves.toBeUndefined()
      expect(logPushDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: run.id, stage: 'notify', error: 'Error:submit-boom'
      }))
      expect(repository.getSummaryForRun(run.id)).toBeDefined()
    } finally {
      repository.close()
    }
  })

  it('gives up waiting after the timeout, records it, and does not hang the publish', async () => {
    // 2026-12-01 的真实形状：提交排在那条唯一队列上等不到执行，生产者一直 await。
    vi.useFakeTimers()
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      repository.appendEventGroup(group)
      repository.appendSnapshot(snapshot())
      const run = claimedRun(repository, 'market')
      const logPushDiagnostic = vi.fn()
      const pending = marketAnalysisLine.persist(run, output, {
        repository, snapshot: snapshot(), now: later, idFactory: () => 'mi-as-1', logPushDiagnostic,
        notifyAnalysisConclusion: () => new Promise<void>(() => {}) // 永不 settle
      })
      await vi.advanceTimersByTimeAsync(analysisConclusionPushPolicy.notifyTimeoutMs + 1)
      await expect(pending).resolves.toBeUndefined()
      expect(logPushDiagnostic).toHaveBeenCalledWith(expect.objectContaining({
        marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: run.id, stage: 'notify',
        error: 'Error:analysis-conclusion-notify-timeout'
      }))
    } finally {
      vi.useRealTimers()
      repository.close()
    }
  })
})
