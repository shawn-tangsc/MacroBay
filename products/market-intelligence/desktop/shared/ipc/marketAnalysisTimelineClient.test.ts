import { afterEach, describe, expect, it, vi } from 'vitest'

import { marketAnalysisTimelineClient, type MarketAnalysisRunDetail, type MarketAnalysisTimelineDetail } from './marketAnalysisTimelineClient'

const asOf = '2026-09-28T00:00:00.000Z'

afterEach(() => vi.unstubAllGlobals())

/**
 * 这些用例断言的都是**成功**详情（有摘要那一档）。失败行只有运行那一半，摘要为 `null`——
 * 它在 `AnalysisFailurePanel` 那条线上断言，不在这里混着写。
 */
function publishedSummary(result: Awaited<ReturnType<typeof marketAnalysisTimelineClient.getDetail>>): MarketAnalysisTimelineDetail['summary'] {
  if (result.state !== 'available' || result.detail.summary === null) throw new Error('expected a published detail')
  return result.detail.summary
}

describe('marketAnalysisTimelineClient', () => {
  it('passes only a bounded renderer-safe timeline DTO to the workspace', async () => {
    const invoke = vi.fn(async () => ({
      schemaVersion: 1,
      items: [{
        id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published',
        occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1,
        triggerStatus: { triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decidedAt: asOf }
      }],
      nextCursor: null
    }))
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    await expect(marketAnalysisTimelineClient.listTimeline()).resolves.toEqual({
      state: 'available',
      page: {
        schemaVersion: 1,
        items: [{
          id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published',
          occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', direction: null, version: 1, triggerStatus: { triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decidedAt: asOf }, groupType: null, groupSubject: null
        }],
        nextCursor: null
      }
    })
    expect(invoke).toHaveBeenCalledWith('market-intelligence', 'marketAnalysis.listTimeline', {})
  })

  it('carries the group that a row belongs to, and drops a label that is not text', async () => {
    const named = {
      id: 'mi-tl-2', eventGroupId: 'mi-eg-news', analysisRunId: null, kind: 'review', status: 'published',
      occurredAt: asOf, summaryRef: null, safeTitle: '市场分析已生成', safeExcerpt: '偏空。', version: 1,
      groupType: 'sentiment', groupSubject: 'A Nasdaq-listed company may sell $450 million bitcoin'
    }
    const malformed = { ...named, id: 'mi-tl-3', groupType: 7, groupSubject: null }
    const invoke = vi.fn(async () => ({ schemaVersion: 1, items: [named, malformed], nextCursor: null }))
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.listTimeline()
    expect(result.state).toBe('available')
    const [first, second] = result.state === 'available' ? result.page.items : []
    expect(first).toMatchObject({ groupType: 'sentiment', groupSubject: 'A Nasdaq-listed company may sell $450 million bitcoin' })
    expect(second).toMatchObject({ groupType: null, groupSubject: null })
  })

  it('passes a structured conclusion through and keeps its direction key', async () => {
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '收益率上行压制风险资产。', direction: 'bearish' as const, version: 1
    }
    const conclusion = {
      direction: 'bearish', summary: '收益率上行压制风险资产。', change: 'ETF 净流出。',
      causalChain: '通胀高于前值 → 实际利率上升 → 风险资产承压。',
      conditions: ['通胀粘性持续。'], macro: '美债收益率上行。', evidenceStrength: null, dataGaps: ['缺少市场预期值。']
    }
    const summary = {
      id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
      conclusion, knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
      scenarios: [], directions: [{ horizon: 'short', direction: 'bearish', rationale: '收益率上行。', confidence: 'medium', evidenceRefIds: ['mi-ev-1'] }],
      nextCatalysts: [], dataCaveats: [], evidenceRefs: ['mi-ev-1'], createdAt: asOf
    }
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
      }
      if (method === 'marketAnalysis.getSummary') return summary
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.getDetail(entry)
    expect(result.state).toBe('available')
    expect(publishedSummary(result).conclusion?.direction).toBe('bearish')
    expect(publishedSummary(result).eventAssessment).toBeUndefined()
  })

  it('keeps a schema-3 conclusion readable when it carries the per-news newsImpact field', async () => {
    // R37 给按条解读的结论加了 newsImpact。详情抽屉不渲染它，但**它存在时不能把整份结论
    // 判成不可读**——线上 2026-11-17 07:26 那次「读取失败」就是这一条：多一个可选字段，
    // 时间轴详情和最新结论卡整块打不开。
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '偏空。', direction: 'bearish' as const, version: 1
    }
    const summary = {
      id: 'mi-as-1', schemaVersion: 3, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
      conclusion: {
        direction: 'bearish', summary: '偏空。', change: 'ETF 净流出。', causalChain: '资金流出 → 承压。',
        conditions: ['持续流出。'], macro: null, evidenceStrength: null, dataGaps: [],
        newsImpact: { verdict: 'evaluated', checks: [{ effect: 'supports', factId: 'mi-fact-1' }] }
      },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], scenarios: [],
      directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['mi-ev-1'], createdAt: asOf
    }
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
      }
      if (method === 'marketAnalysis.getSummary') return summary
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.getDetail(entry)
    expect(result.state).toBe('available')
    expect(publishedSummary(result).conclusion?.direction).toBe('bearish')
  })

  /**
   * 「这条结论是用英文写的」这句事实只能来自记录本身：
   * v2 摘要带 `proseLanguage`，v1 摘要没有它——读出来就是不标注，绝不当成当前语言，
   * 也不许把一个怪值当成语言。
   */
  it('carries the generation language a v2 summary recorded, and leaves a v1 summary without one', async () => {
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '偏空。', direction: 'bearish' as const, version: 1
    }
    const base = {
      id: 'mi-as-1', analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
      conclusion: { direction: 'bearish', summary: '偏空。', change: 'ETF 净流出。', causalChain: '资金流出 → 承压。', conditions: ['持续流出。'], macro: null, evidenceStrength: null, dataGaps: [] },
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], scenarios: [], directions: [],
      nextCatalysts: [], dataCaveats: [], evidenceRefs: ['mi-ev-1'], createdAt: asOf
    }
    const run = {
      id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
      queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
    }
    const detailFor = async (summary: Record<string, unknown>): Promise<MarketAnalysisRunDetail | undefined> => {
      const invoke = vi.fn(async (_productId: string, method: string) => {
        if (method === 'marketAnalysis.getAnalysisRun') return run
        if (method === 'marketAnalysis.getSummary') return summary
        return []
      })
      vi.stubGlobal('window', { platform: { products: { invoke } } })
      const result = await marketAnalysisTimelineClient.getDetail(entry)
      return result.state === 'available' ? result.detail : undefined
    }

    // v2：语言读得出来。
    const v2 = await detailFor({ ...base, schemaVersion: 2, proseLanguage: 'en-US' })
    expect(v2?.summary?.proseLanguage).toBe('en-US')
    // v1：没有字段 → 不标注（undefined），详情照常可用。
    const v1 = await detailFor({ ...base, schemaVersion: 1 })
    expect(v1).toBeDefined()
    expect(v1?.summary?.proseLanguage).toBeUndefined()
    // v3（失效条件结构化的那一版）：读取端同样要认，不能因为升版把旧版本之外的一律拒掉。
    const v3 = await detailFor({ ...base, schemaVersion: 3, proseLanguage: 'zh-CN' })
    expect(v3).toBeDefined()
    // 脏值：不认，但也别把整条详情判成读不到。
    const dirty = await detailFor({ ...base, schemaVersion: 2, proseLanguage: 'fr-FR' })
    expect(dirty).toBeDefined()
    expect(dirty?.summary?.proseLanguage).toBeUndefined()
  })

  it('fails closed when the product IPC is unavailable or extends the safe contract', async () => {
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => ({ schemaVersion: 1, items: [], nextCursor: null, extra: true })) } } })
    await expect(marketAnalysisTimelineClient.listTimeline()).resolves.toEqual({ state: 'unavailable', reason: 'read-failed' })
  })

  it('distinguishes an empty published timeline from an unavailable product IPC', async () => {
    // 空页是「读到了，确实没有」；模块没起来是「读不到」——两者绝不许塌成同一个形状，
    // 塌了界面就只能把「读不到」画成「暂无」（2026-11-17 用户截图那张卡片）。
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => ({ schemaVersion: 1, items: [], nextCursor: null })) } } })
    await expect(marketAnalysisTimelineClient.listTimeline())
      .resolves.toEqual({ state: 'available', page: { schemaVersion: 1, items: [], nextCursor: null } })
    // 主进程在模块启动失败时抛的就是这个码。
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => { throw new Error('product-runtime-unavailable') }) } } })
    await expect(marketAnalysisTimelineClient.listTimeline()).resolves.toMatchObject({ state: 'unavailable', reason: 'product-runtime-unavailable' })
    // 其余读失败也说「读不到」，但不冒充「模块没起来」。
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => { throw new Error('socket hang up') }) } } })
    await expect(marketAnalysisTimelineClient.listTimeline()).resolves.toMatchObject({ state: 'unavailable', reason: 'read-failed' })
  })

  it('joins a selected timeline entry only to its matching safe run and summary detail', async () => {
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
    }
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 2, change: { summary: '~actual:3.2->3.4', facts: [{ domain: 'macro', subject: 'CPI', metric: 'actual', unit: 'percent', kind: 'changed', previousValue: '3.2', value: '3.4' }], missingDomainsAdded: [], missingDomainsRemoved: [], caveatsAdded: 0, caveatsRemoved: 0, evidenceRefsAdded: 0, evidenceRefsRemoved: 0 }
      }
      if (method === 'marketAnalysis.getSummary') return {
        id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
        eventAssessment: '市场情绪偏谨慎', knownFacts: [], transmissionHypotheses: [], marketReaction: [],
        supportingEvidence: [], counterEvidence: [], scenarios: [], nextCatalysts: [], dataCaveats: ['资金费率不可比'], evidenceRefs: ['ev-1', 'ev-2'], createdAt: asOf
      }
      return [{
        id: 'mi-pr-1', summaryId: 'mi-as-1', asset: 'BTC', horizonStart: asOf, horizonEnd: '2026-09-28T01:00:00.000Z',
        baseCase: '震荡', conditions: ['区间不破'], invalidation: '跌破支撑', nextCatalyst: null, status: 'pending', verificationDueAt: '2026-09-28T01:00:00.000Z', createdAt: asOf
      }]
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    await expect(marketAnalysisTimelineClient.getDetail(entry)).resolves.toEqual(expect.objectContaining({
      state: 'available', detail: expect.objectContaining({
        run: expect.objectContaining({ evidenceCount: 2, change: { summary: '~actual:3.2->3.4', facts: [{ domain: 'macro', subject: 'CPI', metric: 'actual', unit: 'percent', kind: 'changed', previousValue: '3.2', value: '3.4' }], missingDomainsAdded: [], missingDomainsRemoved: [], caveatsAdded: 0, caveatsRemoved: 0, evidenceRefsAdded: 0, evidenceRefsRemoved: 0 } }),
        summary: expect.objectContaining({ version: 1, evidenceCount: 2 }),
        predictions: [expect.objectContaining({ asset: 'BTC', status: 'pending' })]
      })
    }))
  })

  it('names the refusals a reader can act on instead of blaming the model configuration', async () => {
    const entry = { id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null, occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: 't', safeExcerpt: 'e', version: 1 }
    void entry
    const invokeFor = (error: string) => vi.fn(async () => { throw new Error(error) })
    const cases: readonly (readonly [string, string])[] = [
      // A click during a restart hits this one: the main process answers before its runtime is wired.
      ['analysis-initial-request-unavailable', 'not-ready'],
      ['analysis-not-eligible', 'not-eligible'],
      ['analysis-already-available', 'already-available'],
      // 没有可用模型：一次冻结都没排。它不是「服务还没起来」，也不能落成「排不上队」。
      ['analysis-provider-not-ready', 'provider-not-ready'],
      // 证据引不出来（原始记录已不在保留期）：重试不会自己好。
      ['analysis-missing-evidence:news-trigger-evidence-missing', 'insufficient-evidence'],
      // 内部校验没过（冻结载荷/快照/运行形状）：重试通常没用，但也不能再说「请稍后重试」。
      ['analysis-invalid-job-payload', 'internal-failure'],
      ['analysis-snapshot-invalid', 'internal-failure'],
      // 冻结链之外、认不出的码仍按「可能暂时性」处理；原始串进日志，不在这里编原因。
      ['analysis-frozen-snapshot-expired', 'failed'],
      ['something-else-entirely', 'failed']
    ]
    for (const [error, reason] of cases) {
      vi.stubGlobal('window', { platform: { products: { invoke: invokeFor(error) } } })
      await expect(marketAnalysisTimelineClient.requestInitialAnalysis(undefined, 'refresh')).resolves.toEqual({ state: 'unavailable', reason })
    }
  })

  /**
   * 2026-12-07 09:5x：「立即分析」的链路下拉。选了才带 `moduleId`；不选时载荷**逐字**还是老形状
   * （连这个键都不出现）——默认项不是新行为。
   */
  it('sends the picked chain, and leaves the default payload byte-identical', async () => {
    const invoke = vi.fn(async () => ({ itemId: 'item-1', queued: true }))
    vi.stubGlobal('window', { platform: { products: { invoke } } })
    await marketAnalysisTimelineClient.requestInitialAnalysis(undefined, 'refresh', undefined, 'fear-greed')
    expect(invoke).toHaveBeenLastCalledWith('market-intelligence', 'marketAnalysis.requestInitialAnalysis', { mode: 'refresh', moduleId: 'fear-greed' })
    await marketAnalysisTimelineClient.requestInitialAnalysis(undefined, 'refresh')
    expect(invoke).toHaveBeenLastCalledWith('market-intelligence', 'marketAnalysis.requestInitialAnalysis', { mode: 'refresh' })
    // 按组重跑（「重新生成这一条」）也能带模块：组里没有条目的那类正是走这条。
    await marketAnalysisTimelineClient.requestInitialAnalysis(undefined, 'refresh', 'mi-eg-1', 'open-interest')
    expect(invoke).toHaveBeenLastCalledWith('market-intelligence', 'marketAnalysis.requestInitialAnalysis', { eventGroupId: 'mi-eg-1', moduleId: 'open-interest' })
  })

  /**
   * 读失败必须留具名诊断（用户 2026-12-07 16:0x：界面报「读取失败」，`app.log` 里搜不到任何时间轴错误）。
   * 三类要分得开：IPC 拒绝、校验器把返回判死、运行时没起来。
   */
  it('leaves a named diagnostic when the timeline read fails or is judged dead', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => { throw new Error('ipc-down') }) } } })
    await expect(marketAnalysisTimelineClient.listTimeline()).resolves.toEqual({ state: 'unavailable', reason: 'read-failed' })
    const rejected = warn.mock.calls.map(call => String(call[0])).join('\n')
    expect(rejected).toContain('MI_TIMELINE_READ_FAILED')
    expect(rejected).toContain('read-failed')

    // 服务端答了、渲染侧的校验器把返回判死：以前与 IPC 拒绝同形，事后分不出是哪一头。
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => ({ items: 'not-a-page' })) } } })
    await expect(marketAnalysisTimelineClient.listTimeline()).resolves.toEqual({ state: 'unavailable', reason: 'read-failed' })
    expect(warn.mock.calls.map(call => String(call[0])).join('\n')).toContain('sanitizer-rejected')
  })

  it('carries "the freeze is still running" as preparing, not as a failed request', async () => {
    // 主进程回答 `preparing:true` 表示冻结作业还在跑、只是没在观察窗里结束。它与「提交成功」
    // 不是同一条消息：界面要说「正在准备，不用再点」，而不是「请求未成功」。
    const invoke = vi.fn(async () => ({ itemId: 'item-1', queued: true, preparing: true }))
    vi.stubGlobal('window', { platform: { products: { invoke } } })
    await expect(marketAnalysisTimelineClient.requestInitialAnalysis(undefined, 'refresh'))
      .resolves.toEqual({ state: 'queued', itemId: 'item-1', preparing: true })
    // 第三个键只认这一个值：别的形状仍是「认不出的回答」，不许当成功。
    invoke.mockResolvedValue({ itemId: 'item-1', queued: true, preparing: 'no' } as never)
    await expect(marketAnalysisTimelineClient.requestInitialAnalysis(undefined, 'refresh'))
      .resolves.toEqual({ state: 'unavailable', reason: 'failed' })
  })

  it('carries which open a slot run served, and drops a malformed one instead of the entry', async () => {
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.listTimeline') return {
        schemaVersion: 1, nextCursor: null,
        items: [
          { id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1,
            // A delayed catch-up of the European open, as the reader saw it: the line has to be able
            // to say which open it was, or a 01:21 analysis labelled "欧洲盘" looks like a mistake.
            triggerStatus: { triggerKey: 'schedule.europe.open', reasonCode: 'session-slot-europe', decidedAt: '2026-10-13T17:21:16.780Z', slotOpenAt: '2026-10-13T08:00:00.000Z', slotDelayed: true } },
          { id: 'mi-tl-2', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-2', kind: 'analysis', status: 'published', occurredAt: asOf, summaryRef: 'mi-as-2', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1,
            // An unreadable open is dropped; the decision itself still explains the run.
            triggerStatus: { triggerKey: 'schedule.asia.open', reasonCode: 'session-slot-asia', decidedAt: '2026-10-13T17:21:16.780Z', slotOpenAt: 'yesterday' } }
        ]
      }
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const page = await marketAnalysisTimelineClient.listTimeline()
    expect(page.state).toBe('available')
    const items = page.state === 'available' ? page.page.items : []
    expect(items[0]?.triggerStatus).toEqual({
      triggerKey: 'schedule.europe.open', reasonCode: 'session-slot-europe', decidedAt: '2026-10-13T17:21:16.780Z',
      slotOpenAt: '2026-10-13T08:00:00.000Z', slotDelayed: true
    })
    expect(items[1]?.triggerStatus).toEqual({ triggerKey: 'schedule.asia.open', reasonCode: 'session-slot-asia', decidedAt: '2026-10-13T17:21:16.780Z' })
  })

  it('renders a conclusion that cites more claims than the render bound, instead of blanking itself', async () => {
    // The real defect: the newest conclusion cited 54 facts, the panel's 50-item bound is a rendering
    // limit rather than a validity rule, and rejecting the payload turned the whole detail into
    // "详情暂不可用" for the richest analysis in the store.
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
    }
    const knownFacts = Array.from({ length: 54 }, (_, index) => ({ factId: `f${index}`, statement: `事实 ${index}`, evidenceRefIds: ['ev-1'] }))
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'correction', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
      }
      if (method === 'marketAnalysis.getSummary') return {
        id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
        eventAssessment: '方向：偏空：资金面转弱。', knownFacts, transmissionHypotheses: [], marketReaction: [],
        supportingEvidence: [], counterEvidence: [], scenarios: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-1'], createdAt: asOf
      }
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.getDetail(entry)
    expect(result.state).toBe('available')
    expect(publishedSummary(result).knownFacts).toHaveLength(50)
  })

  it('keeps a summary that cites more evidence rows than a timeline page holds', async () => {
    // The reported symptom: 最新 AI 结论 said "最新结论详情暂不可用" for the newest node and healed by
    // itself once a smaller run became the newest one. The stored snapshot cited 62 evidence rows and
    // the renderer rejected any string list longer than the 50-item timeline page — a payload bound
    // applied to a validity rule, which blanked exactly the richest analysis.
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
    }
    const evidenceRefs = Array.from({ length: 62 }, (_, index) => `query:source:metric:${index}`)
    const longList = (prefix: string) => Array.from({ length: 54 }, (_, index) => `${prefix} ${index}`)
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'correction', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: evidenceRefs.length
      }
      if (method === 'marketAnalysis.getSummary') return {
        id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
        conclusion: {
          direction: 'bearish', summary: '资金面收缩压制风险资产。', change: 'ETF 连续净流出。',
          causalChain: 'ETF 净流出 → 现货买盘减弱 → 价格承压。', conditions: longList('条件'), macro: null,
          evidenceStrength: null, dataGaps: longList('缺口')
        },
        knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
        scenarios: [], directions: [], nextCatalysts: [], dataCaveats: longList('限制'), evidenceRefs, createdAt: asOf
      }
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.getDetail(entry)
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(publishedSummary(result).conclusion?.summary).toBe('资金面收缩压制风险资产。')
    expect(publishedSummary(result).conclusion?.conditions).toHaveLength(54)
    expect(publishedSummary(result).dataCaveats).toHaveLength(54)
    // Counted, not truncated: the audit number must be what the run actually cited.
    expect(publishedSummary(result).evidenceCount).toBe(62)
  })

  it('carries the operation directions through the wire, one row per horizon', async () => {
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
    }
    const directions = [
      { horizon: 'short', direction: '偏多', rationale: '资金流转正。', confidence: 'medium', evidenceRefIds: ['ev-1'] },
      { horizon: 'medium', direction: '震荡', rationale: '缺少方向性资金。', confidence: 'low', evidenceRefIds: ['ev-1'] },
      { horizon: 'long', direction: '暂不判断', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: ['ev-1'] }
    ]
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'correction', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
      }
      if (method === 'marketAnalysis.getSummary') return {
        id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
        eventAssessment: '方向：偏多：资金流转正。', knownFacts: [], transmissionHypotheses: [], marketReaction: [],
        supportingEvidence: [], counterEvidence: [], scenarios: [], directions, nextCatalysts: [],
        dataCaveats: [], evidenceRefs: ['ev-1'], createdAt: asOf
      }
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.getDetail(entry)
    expect(result.state).toBe('available')
    // The whole detail used to be dropped when a key it did not know appeared; the sanitiser must
    // both accept the field and actually return it (scenarios was accepted and then thrown away).
    expect(publishedSummary(result).directions).toEqual([
      { horizon: 'short', direction: '偏多', rationale: '资金流转正。', confidence: 'medium' },
      { horizon: 'medium', direction: '震荡', rationale: '缺少方向性资金。', confidence: 'low' },
      { horizon: 'long', direction: '暂不判断', rationale: '长期证据不足。', confidence: 'low' }
    ])
  })

  it('drops the whole detail when the directions are malformed, and keeps working without them', async () => {
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
    }
    const summary = (directions?: unknown) => ({
      id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
      eventAssessment: '方向：偏多：资金流转正。', knownFacts: [], transmissionHypotheses: [], marketReaction: [],
      supportingEvidence: [], counterEvidence: [], scenarios: [], ...(directions === undefined ? {} : { directions }),
      nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-1'], createdAt: asOf
    })
    const invokeFor = (payload: unknown) => vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'correction', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
      }
      if (method === 'marketAnalysis.getSummary') return payload
      return []
    })

    // A summary published before the field existed stays readable.
    vi.stubGlobal('window', { platform: { products: { invoke: invokeFor(summary()) } } })
    const legacy = await marketAnalysisTimelineClient.getDetail(entry)
    expect(legacy.state).toBe('available')
    expect(legacy.state === 'available' ? publishedSummary(legacy).directions : undefined).toBeUndefined()

    // A row missing its reason is malformed, and the panel must not print half of it.
    vi.stubGlobal('window', { platform: { products: { invoke: invokeFor(summary([{ horizon: 'short', direction: '偏多', confidence: 'medium', evidenceRefIds: [] }])) } } })
    await expect(marketAnalysisTimelineClient.getDetail(entry)).resolves.toEqual({ state: 'unavailable' })
  })

  it('still renders a run that does not carry the optional change summary', async () => {
    // A renderer can be newer than the local service that answers the IPC (an app
    // that has not been restarted yet), so an absent optional field must not turn
    // the whole detail into "unavailable".
    const entry = {
      id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const, groupType: null, groupSubject: null, triggerStatus: null,
      occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
    }
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return {
        id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
        queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 2
      }
      if (method === 'marketAnalysis.getSummary') return {
        id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
        eventAssessment: '市场情绪偏谨慎', knownFacts: [], transmissionHypotheses: [], marketReaction: [],
        supportingEvidence: [], counterEvidence: [], scenarios: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-1'], createdAt: asOf
      }
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })

    const result = await marketAnalysisTimelineClient.getDetail(entry)
    expect(result.state).toBe('available')
    expect(publishedSummary(result).eventAssessment).toBe('市场情绪偏谨慎')
  })
})

/**
 * 2026-11-08 的事故复现：服务侧多写了一个可选顶层键（`divergences`，空数组），
 * 读取端的白名单不认得它，于是整条详情被判成「暂不可用」——数据完好、时间轴能看、卡片读不到。
 *
 * 判据：**多一个可选键不许把整条详情拒掉**；而且产品的口径是「进结果、不进详情渲染」，
 * 所以认得它、但不把它带进详情。
 */
describe('a summary that carries the optional divergences key', () => {
  const entry = {
    id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const,
    groupType: null, groupSubject: null, triggerStatus: null,
    occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '摘要', version: 1
  }
  const run = {
    id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
    queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1
  }
  const baseSummary = {
    id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
    eventAssessment: '市场情绪偏谨慎', knownFacts: [], transmissionHypotheses: [], marketReaction: [],
    supportingEvidence: [], counterEvidence: [], scenarios: [], nextCatalysts: [], dataCaveats: [],
    evidenceRefs: ['ev-1'], createdAt: asOf
  }

  const readDetail = async (summary: unknown) => {
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return run
      if (method === 'marketAnalysis.getSummary') return summary
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })
    return marketAnalysisTimelineClient.getDetail(entry)
  }

  it('stays readable when the key is an empty array (this exact payload broke the card)', async () => {
    const result = await readDetail({ ...baseSummary, divergences: [] })
    expect(result.state).toBe('available')
    expect(publishedSummary(result).eventAssessment).toBe('市场情绪偏谨慎')
  })

  it('stays readable when the key has entries, and does not render them as a second account', async () => {
    const result = await readDetail({ ...baseSummary, divergences: [{ pairId: 'narrative-price', stance: 'diverging' }] })
    expect(result.state).toBe('available')
    // 进结果、不进详情渲染：读取端认得它，但不把第二套说法带到界面上。
    expect(result.state === 'available' ? (publishedSummary(result) as Record<string, unknown>).divergences : 'missing').toBeUndefined()
  })
})

/**
 * 「因为什么触发」这一行要的那一列（用户 2026-11-27）。
 *
 * 它跟着运行记录一起读出来，**但是可选的**：跑这条 IPC 的主进程可能比渲染层老，少这一列只
 * 意味着这屏不显示触发来源，不许把整张详情判成「读不到」。
 */
describe('the detail payload carries what triggered the run', () => {
  const entry = {
    id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis' as const, status: 'published' as const,
    groupType: null, groupSubject: null, triggerStatus: null, occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成',
    safeExcerpt: '偏空。', direction: 'bearish' as const, version: 1
  }
  const summary = {
    id: 'mi-as-1', schemaVersion: 3, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
    conclusion: { direction: 'bearish', summary: '偏空。', change: 'ETF 净流出。', causalChain: '资金流出 → 承压。', conditions: ['持续流出。'], macro: null, evidenceStrength: null, dataGaps: [] },
    knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], scenarios: [], directions: [],
    nextCatalysts: [], dataCaveats: [], evidenceRefs: ['mi-ev-1'], createdAt: asOf
  }
  const runWith = (extra: Record<string, unknown>) => ({
    id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
    queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1, ...extra
  })
  const detailFrom = async (run: Record<string, unknown>) => {
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'marketAnalysis.getAnalysisRun') return run
      if (method === 'marketAnalysis.getSummary') return summary
      return []
    })
    vi.stubGlobal('window', { platform: { products: { invoke } } })
    return marketAnalysisTimelineClient.getDetail(entry)
  }

  it('carries the run record trigger key through to the detail', async () => {
    const result = await detailFrom(runWith({ triggerKey: 'schedule.asia.open' }))
    expect(result.state).toBe('available')
    expect(result.state === 'available' ? result.detail.run.triggerKey : undefined).toBe('schedule.asia.open')
  })

  it('stays readable when the answering main process predates the field', async () => {
    const result = await detailFrom(runWith({}))
    expect(result.state).toBe('available')
    expect(result.state === 'available' ? result.detail.run.triggerKey : 'missing').toBeUndefined()
  })

  it('drops a trigger key that is not text instead of blanking the whole detail', async () => {
    const result = await detailFrom(runWith({ triggerKey: 7 }))
    expect(result.state).toBe('available')
    expect(result.state === 'available' ? result.detail.run.triggerKey : 'missing').toBeUndefined()
  })
})
