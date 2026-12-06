import { describe, expect, it, vi } from 'vitest'

import { getSource } from '../application/providerRegistry'
import { createAnalysisTimelineService } from './analysisTimelineService'
import { rendererBriefingEntryOf } from './analysisTimelineBriefing'

describe('analysisTimelineService', () => {
  it('allows follow-up on a historical successful run without replacing it with the current summary', async () => {
    const service = createAnalysisTimelineService({
    repository: {
      getEventGroup: () => ({ id: 'mi-eg-1', currentSummaryId: 'mi-as-new' }),
      getRun: () => ({ id: 'mi-ar-old', eventGroupId: 'mi-eg-1', status: 'succeeded' }),
      getSummaryForRun: () => ({ id: 'mi-as-old', analysisRunId: 'mi-ar-old', eventGroupId: 'mi-eg-1' }),
      getSummary: () => ({ id: 'mi-as-new', analysisRunId: 'mi-ar-new', eventGroupId: 'mi-eg-1' })
    } as never, timeZone: () => 'Asia/Shanghai', createFollowUpSession: async () => 's-1' })
    await expect(service.startFollowUp({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-old' })).resolves.toMatchObject({ analysisRunId: 'mi-ar-old', sessionId: 's-1' })
  })
  it('returns renderer-safe paged timeline data with an opaque cursor', () => {
    const fullAssessment = `${'宏观数据已发布，资本流向与价格反应需要结合后续证据判断。'.repeat(12)}结论仍需观察。`
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: [{ id: 'mi-tl-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: fullAssessment.slice(0, 240), version: 1 }], nextCursor: 'opaque-cursor' })),
        getSummary: vi.fn(() => ({ eventAssessment: fullAssessment }))
      } as never
    })

    const page = service.listTimeline({ eventGroupId: 'mi-eg-1', limit: 50 })

    expect(page).toEqual({ schemaVersion: 1, items: [{ id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: fullAssessment, direction: null, version: 1, runKey: 'mi-ar-1', failureCode: null, triggerStatus: null, groupType: null, groupSubject: null }], nextCursor: 'opaque-cursor' })
    expect(() => JSON.parse(page.nextCursor!)).toThrow()
  })

  it('publishes the structured verdict and its direction key for current summaries', () => {
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: [{ id: 'mi-tl-2', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-2', kind: 'analysis', status: 'published', occurredAt: '2026-09-29T00:00:00.000Z', summaryRef: 'mi-as-2', safeTitle: '市场分析已生成', safeExcerpt: null, version: 2 }], nextCursor: null })),
        getSummary: vi.fn(() => ({ conclusion: { direction: 'bearish', summary: '收益率上行压制风险资产。' } }))
      } as never
    })

    const [entry] = service.listTimeline({ eventGroupId: 'mi-eg-1', limit: 50 }).items
    expect(entry?.safeExcerpt).toBe('收益率上行压制风险资产。')
    expect(entry?.direction).toBe('bearish')
  })

  /**
   * 盘口档的行正文是四段（用户 18:4x）：过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议。
   * 判据是行里出现这四个小标题，且「建议」「避免」各自成行；只给一句总结的旧行不受影响。
   */
  it('renders the four session sections into the row body, in the reader order', () => {
    const service = createAnalysisTimelineService({
      timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: [{ id: 'mi-tl-9', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-9', kind: 'analysis', status: 'published', occurredAt: '2026-12-06T10:42:00.000Z', summaryRef: 'mi-as-9', safeTitle: '定时盘口', safeExcerpt: '这一盘别追高。', version: 2 }], nextCursor: null })),
        getSummary: vi.fn(() => ({
          proseLanguage: 'zh-CN',
          conclusion: { direction: 'range', summary: '这一盘别追高。' },
          sessionNarrative: {
            previous: 'BTC 过去 8 小时涨 2.79%，强过 ETH。', judgement: '杠杆在加仓，现货没跟。',
            expectation: '后面 8 小时偏震荡。', plan: '这一盘别追高。'
          },
          sessionPlan: { suggested: '等回踩确认再分批', avoid: '在第一根放量里追' }
        }))
      } as never
    })

    const excerpt = service.listTimeline({ eventGroupId: 'mi-eg-1', limit: 50 }).items[0]!.safeExcerpt!
    const lines = excerpt.split('\n')
    expect(lines[0]).toBe('过去 8 小时')
    expect(excerpt).toContain('后面 8 小时预期')
    expect(excerpt).toContain('原因')
    expect(excerpt).toContain('操作建议')
    expect(excerpt.indexOf('后面 8 小时预期')).toBeLessThan(excerpt.indexOf('原因'))
    // 建议与避免各自成行，不许并成一段。
    expect(excerpt).toContain('建议：等回踩确认再分批\n避免：在第一根放量里追')
    // 行里不再只显示那句总结。
    expect(excerpt).not.toBe('这一盘别追高。')
  })

  it('restores a complete assessment for a historical node whose stored excerpt was truncated', () => {
    const fullAssessment = `${'宏观数据已发布，资本流向与价格反应需要结合后续证据判断。'.repeat(12)}结论仍需观察。`
    const truncated = fullAssessment.slice(0, 240)
    const entry = { id: 'mi-tl-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: truncated, version: 1 }
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: { listTimeline: vi.fn(() => ({ items: [entry], nextCursor: null })), getSummary: vi.fn(() => ({ eventAssessment: fullAssessment })) } as never
    })

    const [restored] = service.listTimeline({ eventGroupId: 'mi-eg-1', limit: 50 }).items
    expect(restored?.safeExcerpt).toBe(fullAssessment)
    expect(restored?.safeExcerpt).not.toBe(truncated)
  })

  it('reads the complete assessment through the entry lookup used by node selection', () => {
    const fullAssessment = `${'宏观数据已发布，资本流向与价格反应需要结合后续证据判断。'.repeat(12)}结论仍需观察。`
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        getTimelineEntry: vi.fn(() => ({ id: 'mi-tl-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: fullAssessment.slice(0, 240), version: 1 })),
        getSummary: vi.fn(() => ({ eventAssessment: fullAssessment }))
      } as never
    })

    expect(service.getTimelineEntry('mi-tl-1').safeExcerpt).toBe(fullAssessment)
  })

  it('carries the run module and the run own trigger key, three states included', () => {
    // 徽记的唯一来源是运行行：有值→模块生肖；null→按精确键族判盘口/重跑；缺席→旧行，牛。
    const at = '2026-11-30T05:00:00.000Z'
    const row = (id: string) => ({ id: `mi-tl-${id}`, schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: `mi-ar-${id}`, kind: 'analysis', status: 'published', occurredAt: at, summaryRef: `mi-as-${id}`, safeTitle: '市场分析已生成', safeExcerpt: null, version: 1 })
    const runs: Record<string, unknown> = {
      'mi-ar-value': { id: 'mi-ar-value', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: 'capital', triggerKey: 'signal.capital.stablecoin-flow' },
      'mi-ar-null': { id: 'mi-ar-null', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: null, triggerKey: 'manual.refresh' },
      'mi-ar-old': { id: 'mi-ar-old', eventGroupId: 'mi-eg-1', status: 'succeeded', triggerKey: 'macro.actual.first-confirmed' }
    }
    const service = createAnalysisTimelineService({
      timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: [row('value'), row('null'), row('old')], nextCursor: null })),
        getSummary: vi.fn(() => undefined),
        getRun: vi.fn((id: string) => runs[id])
      } as never
    })

    const items = service.listTimeline({ limit: 50 }).items
    const byRun = new Map(items.map(item => [item.analysisRunId, item]))
    expect(byRun.get('mi-ar-value')?.moduleId).toBe('capital')
    expect(byRun.get('mi-ar-value')?.triggerKey).toBe('signal.capital.stablecoin-flow')
    // null 是「新行但没有模块归属」，要留着这个 null；缺席是「上一版写的行，不知道」，字段不出现。
    expect(byRun.get('mi-ar-null')?.moduleId).toBeNull()
    expect(Object.prototype.hasOwnProperty.call(byRun.get('mi-ar-null'), 'moduleId')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(byRun.get('mi-ar-old'), 'moduleId')).toBe(false)
    expect(byRun.get('mi-ar-old')?.triggerKey).toBe('macro.actual.first-confirmed')
  })

  it('fills in the module of rows written before the column existed, from an exact signal key', () => {
    // 只补显示、不写库：老行的 module_id 是 null（列落地前写的），但 `signal.<模块>.*` 的
    // 第二段就是闭集里的模块 id——这不是猜，是精确规则。
    const at = '2026-11-30T05:00:00.000Z'
    const row = (id: string) => ({ id: `mi-tl-${id}`, schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: `mi-ar-${id}`, kind: 'analysis', status: 'published', occurredAt: at, summaryRef: `mi-as-${id}`, safeTitle: '市场分析已生成', safeExcerpt: null, version: 1 })
    const runs: Record<string, unknown> = {
      'mi-ar-old': { id: 'mi-ar-old', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: null, triggerKey: 'signal.market-state.range-break-nasdaq' },
      'mi-ar-alien': { id: 'mi-ar-alien', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: null, triggerKey: 'signal.legacy-thing.x' },
      'mi-ar-record': { id: 'mi-ar-record', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: 'capital', triggerKey: 'signal.market-state.range-break-nasdaq' },
      'mi-ar-calendar': { id: 'mi-ar-calendar', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: null, triggerKey: 'calendar.refresh' },
      'mi-ar-schedule': { id: 'mi-ar-schedule', eventGroupId: 'mi-eg-1', status: 'succeeded', moduleId: null, triggerKey: 'schedule.europe.open' }
    }
    const service = createAnalysisTimelineService({
      timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: ['old', 'alien', 'record', 'calendar', 'schedule'].map(row), nextCursor: null })),
        getSummary: vi.fn(() => undefined),
        getRun: vi.fn((id: string) => runs[id])
      } as never
    })

    const byRun = new Map(service.listTimeline({ limit: 50 }).items.map(item => [item.analysisRunId, item.moduleId]))
    expect(byRun.get('mi-ar-old')).toBe('market-state')
    // 闭集外的段不取：那是另一个名字，不是模块。
    expect(byRun.get('mi-ar-alien')).toBeNull()
    // 记录与键不一致：以记录为准（防分叉），不拿键去覆盖记录。
    expect(byRun.get('mi-ar-record')).toBe('capital')
    // 精确键族/定时盘口不走这条回填：它们本来就该由渲染层的 null 分支取方框徽记。
    expect(byRun.get('mi-ar-calendar')).toBeNull()
    expect(byRun.get('mi-ar-schedule')).toBeNull()
  })

  it('carries the module on unpublished rows too, so a running or failed row keeps its badge', () => {
    const at = '2026-11-30T05:00:00.000Z'
    const service = createAnalysisTimelineService({
      timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: [], nextCursor: null })),
        records: {
          listRuns: vi.fn(() => [
            { id: 'mi-ar-run', eventGroupId: 'mi-eg-1', analysisPhase: 'correction', status: 'running', failureCode: null, queuedAt: at, startedAt: at, moduleId: 'open-interest', triggerKey: 'signal.open-interest.liquidation', snapshotId: 'mi-es-1' }
          ])
        },
        getEventGroup: vi.fn(() => ({ id: 'mi-eg-1', groupType: 'funding', groupSubject: 'BTC 永续', mergeKey: 'signal|open-interest|2026-11-30' })),
        getSnapshot: vi.fn(() => undefined)
      } as never
    })

    const item = service.listTimeline({ limit: 50 }).items[0]
    expect(item?.status).toBe('running')
    expect(item?.moduleId).toBe('open-interest')
    expect(item?.triggerKey).toBe('signal.open-interest.liquidation')
  })

  it('keeps an empty published assessment instead of falling back to the stored excerpt', () => {
    const entry = { id: 'mi-tl-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '历史截断摘要', version: 1 }
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: { listTimeline: vi.fn(() => ({ items: [entry], nextCursor: null })), getSummary: vi.fn(() => ({ eventAssessment: '' })) } as never
    })

    expect(service.listTimeline({ eventGroupId: 'mi-eg-1', limit: 50 }).items[0]?.safeExcerpt).toBe('')
  })

  it('falls back to the stored excerpt when the summary is unreadable', () => {
    const entry = { id: 'mi-tl-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '历史截断摘要', version: 1 }
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: vi.fn(() => ({ items: [entry], nextCursor: null })),
        getSummary: vi.fn(() => { throw new Error('analysis-summary-not-found') })
      } as never
    })

    expect(service.listTimeline({ eventGroupId: 'mi-eg-1', limit: 50 }).items[0]?.safeExcerpt).toBe('历史截断摘要')
  })

  it('renders the frozen change summary for a run, deriving it when the stored record is absent', () => {
    const facts = [{ factId: 'f1', domain: 'macro', metric: 'actual', value: '3.4' }]
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        getRun: vi.fn(() => ({ id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null, queuedAt: '2026-09-28T00:00:00.000Z', startedAt: null, completedAt: null, snapshotId: 'mi-es-2' })),
        getSnapshot: vi.fn(() => ({ id: 'mi-es-2', eventGroupId: 'mi-eg-1', createdAt: '2026-09-28T00:00:00.000Z', asOf: '2026-09-28T00:00:00.000Z', dataCutoff: '2026-09-28T00:00:00.000Z', snapshotHash: 'h2', facts, missingDomains: [], caveats: [], evidenceRefs: [], change: undefined })),
        listSnapshots: vi.fn(() => [{ id: 'mi-es-1', eventGroupId: 'mi-eg-1', createdAt: '2026-09-27T00:00:00.000Z', snapshotHash: 'h1', facts: [{ ...facts[0], value: '3.2' }], missingDomains: [], caveats: [], evidenceRefs: [] }])
      } as never
    })

    const change = service.getAnalysisRun('mi-ar-1').change
    // The renderer view must not carry the compact encoding: for a large diff it
    // exceeds the renderer's text bound and the whole detail is rejected.
    expect(change).not.toHaveProperty('summary')
    // The renderer must get display fields, not internal identifiers.
    expect(change?.facts).toEqual([expect.objectContaining({ domain: 'macro', metric: 'actual', kind: 'changed', previousValue: '3.2', value: '3.4' })])
  })

  it('carries the failure detail code to the renderer so the drawer can name the reason', () => {
    const service = createAnalysisTimelineService({
      timeZone: () => 'Asia/Shanghai',
      repository: {
        getRun: vi.fn(() => ({
          id: 'mi-ar-fail', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'invalid-output',
          failureCode: 'analysis-invalid-output-schema', failureDetailCode: 'shape:knownFacts',
          queuedAt: '2026-11-30T00:00:00.000Z', startedAt: null, completedAt: '2026-11-30T00:01:00.000Z', snapshotId: 'mi-es-1'
        })),
        getSnapshot: vi.fn(() => ({ id: 'mi-es-1', eventGroupId: 'mi-eg-1', asOf: '2026-11-30T00:00:00.000Z', dataCutoff: '2026-11-30T00:00:00.000Z', snapshotHash: 'h', facts: [], missingDomains: [], caveats: [], evidenceRefs: [] }))
      } as never
    })

    // 用户 2026-11-30：失败原因要能到界面。投影丢这一列，抽屉就只剩罐头句。
    expect(service.getAnalysisRun('mi-ar-fail')).toMatchObject({
      failureCode: 'analysis-invalid-output-schema',
      failureDetailCode: 'shape:knownFacts'
    })
  })

  it('creates one follow-up session only after validating the same event group and run', async () => {
    const createSession = vi.fn(async (input: { existingSessionId?: string }) => {
      if (input.existingSessionId && input.existingSessionId !== 'session-1') throw new Error('analysis-follow-up-unavailable')
      return 'session-1'
    })
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        getEventGroup: vi.fn((id: string) => id === 'mi-eg-1' ? ({ id: 'mi-eg-1', currentSummaryId: 'mi-as-1' }) : undefined),
        getRun: vi.fn(() => ({ id: 'mi-ar-1', eventGroupId: 'mi-eg-1', status: 'succeeded' })),
        getSummaryForRun: vi.fn(() => ({ id: 'mi-as-1', analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1' })),
        getSummary: vi.fn(() => ({ id: 'mi-as-1', analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1' }))
      } as never,
      createFollowUpSession: createSession
    })

    await expect(service.startFollowUp({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1' })).resolves.toEqual({ agentId: 'crypto-market-analyst', sessionId: 'session-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1' })
    expect(createSession).toHaveBeenCalledOnce()
    await expect(service.startFollowUp({ eventGroupId: 'mi-eg-other', analysisRunId: 'mi-ar-1' })).rejects.toThrow('analysis-event-group-not-found')
    await expect(service.startFollowUp({ eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', existingSessionId: 'foreign-session' })).rejects.toThrow('analysis-follow-up-unavailable')
  })
})

function timelineEntry(runId = 'mi-ar-1') {
  return { id: 'mi-tl-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', analysisRunId: runId, kind: 'analysis', status: 'published', occurredAt: '2026-09-28T00:00:00.000Z', summaryRef: null, safeTitle: '市场分析已生成', safeExcerpt: null, version: 1 }
}

const floorDecision = { triggerKey: 'schedule.asia.open', reasonCode: 'session-slot', decision: 'queued', createdAt: '2026-09-27T07:02:09.203Z' }

function serviceFor(run: Record<string, unknown>, entryRunId = String(run.id)) {
  return createAnalysisTimelineService({
    timeZone: () => 'Asia/Shanghai',
    repository: {
    listTimeline: vi.fn(() => ({ items: [timelineEntry(entryRunId)], nextCursor: null })),
    listTriggerLedger: () => [
      { triggerKey: 'calendar.refresh', reasonCode: 'interval-active', decision: 'skipped', createdAt: '2026-09-28T00:00:00.000Z' },
      { triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decision: 'queued', createdAt: '2026-09-28T00:30:00.000Z' },
      floorDecision
    ],
    getEventGroup: () => ({ id: 'mi-eg-1', currentSummaryId: null }),
    getRun: (id: string) => id === run.id ? run : undefined,
    getSummary: () => undefined, getSummaryForRun: () => undefined, listPredictions: () => []
  } as never })
}

it('attaches the decision that explains the entry\'s own run, as tokens only', () => {
  const service = serviceFor({ id: 'mi-ar-1', triggerKey: 'calendar.refresh', queuedAt: '2026-09-28T00:31:00.000Z', completedAt: '2026-09-28T00:32:00.000Z' })
  expect(service.listTimeline({}).items[0]!.triggerStatus)
    .toEqual({ triggerKey: 'calendar.refresh', reasonCode: 'significance-confirmed', decidedAt: '2026-09-28T00:30:00.000Z' })
})

it('explains a reader-triggered entry as the reader\'s, never with the floor\'s decision', () => {
  // The reported defect: every row carried the group's newest explainable decision, so an
  // analysis the reader had just requested displayed the staleness floor's wording.
  const service = serviceFor({ id: 'mi-ar-manual', triggerKey: 'manual.refresh', queuedAt: '2026-09-28T01:00:00.000Z', completedAt: '2026-09-28T01:01:00.000Z' })
  expect(service.listTimeline({}).items[0]!.triggerStatus)
    .toEqual({ triggerKey: 'manual.refresh', reasonCode: 'manual-request', decidedAt: '2026-09-28T01:00:00.000Z' })
})

it('says nothing rather than guessing when the entry\'s run cannot be read', () => {
  const service = serviceFor({ id: 'mi-ar-1', triggerKey: 'calendar.refresh', queuedAt: '2026-09-28T00:31:00.000Z' }, 'mi-ar-absent')
  expect(service.listTimeline({}).items[0]!.triggerStatus).toBeNull()
})

// Two rows published twenty seconds apart are two different events. The list spans event groups,
// so without the group's own name the reader sees the same bearish paragraph posted twice.
describe('analysisTimelineService group identity', () => {
  const groups: Record<string, { id: string; currentSummaryId: string | null; groupType: string; mergeKey: string }> = {
    'mi-eg-news': { id: 'mi-eg-news', currentSummaryId: null, groupType: 'sentiment', mergeKey: 'sentiment|official|sentiment|A Nasdaq-listed company may sell $450 million bitcoin|1494542' },
    'mi-eg-macro': { id: 'mi-eg-macro', currentSummaryId: null, groupType: 'macro', mergeKey: 'macro|official|unknown|unknown|Fed Funds Target Range Upper|1494504' },
    'mi-eg-blank': { id: 'mi-eg-blank', currentSummaryId: null, groupType: 'funding', mergeKey: 'funding|official|unknown|unknown|1494550' }
  }
  const entry = (id: string, eventGroupId: string, occurredAt: string) => ({ id, schemaVersion: 1, eventGroupId, analysisRunId: null, kind: 'analysis' as const, status: 'published' as const, occurredAt, summaryRef: null, safeTitle: '市场分析已生成', safeExcerpt: '偏空。', version: 1 })

  it('names each row with its own group type and subject', () => {
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: () => ({ items: [entry('mi-tl-2', 'mi-eg-news', '2026-10-31T13:36:23.000Z'), entry('mi-tl-1', 'mi-eg-macro', '2026-10-31T13:36:04.000Z')], nextCursor: null }),
        getEventGroup: (id: string) => groups[id],
        getSummary: () => undefined, getRun: () => undefined, listPredictions: () => []
      } as never
    })

    const [newer, older] = service.listTimeline({}).items
    expect(newer).toMatchObject({ groupType: 'sentiment', groupSubject: 'A Nasdaq-listed company may sell $450 million bitcoin' })
    expect(older).toMatchObject({ groupType: 'macro', groupSubject: 'Fed Funds Target Range Upper' })
  })

  it('drops a subject that is only a placeholder instead of captioning the row with it', () => {
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: () => ({ items: [entry('mi-tl-3', 'mi-eg-blank', '2026-10-31T13:36:23.000Z')], nextCursor: null }),
        getEventGroup: (id: string) => groups[id],
        getSummary: () => undefined, getRun: () => undefined, listPredictions: () => []
      } as never
    })

    expect(service.listTimeline({}).items[0]).toMatchObject({ groupType: 'funding', groupSubject: null })
  })

  it('keeps the list readable when the group row cannot be read', () => {
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: () => ({ items: [entry('mi-tl-4', 'mi-eg-gone', '2026-10-31T13:36:23.000Z')], nextCursor: null }),
        getEventGroup: () => { throw new Error('mi_analysis_event_groups is locked') },
        getSummary: () => undefined, getRun: () => undefined, listPredictions: () => []
      } as never
    })

    expect(service.listTimeline({}).items[0]).toMatchObject({ groupType: null, groupSubject: null, safeExcerpt: '偏空。' })
  })

  it('reads one event group once per page, however many of its rows are shown', () => {
    const getEventGroup = vi.fn((id: string) => groups[id])
    const service = createAnalysisTimelineService({
     timeZone: () => 'Asia/Shanghai',
      repository: {
        listTimeline: () => ({
          items: [
            entry('mi-tl-3', 'mi-eg-news', '2026-10-31T13:36:23.000Z'),
            entry('mi-tl-2', 'mi-eg-news', '2026-10-31T13:11:58.000Z'),
            entry('mi-tl-1', 'mi-eg-macro', '2026-10-31T12:55:53.000Z')
          ],
          nextCursor: null
        }),
        getEventGroup,
        getSummary: () => undefined, getRun: () => undefined, listPredictions: () => []
      } as never
    })

    expect(service.listTimeline({}).items.map(item => item.groupSubject))
      .toEqual(['A Nasdaq-listed company may sell $450 million bitcoin', 'A Nasdaq-listed company may sell $450 million bitcoin', 'Fed Funds Target Range Upper'])
    expect(getEventGroup).toHaveBeenCalledTimes(2)
  })

  it('names each data source the way the registry does, never with an internal id', () => {
    // 用户 2026-12-02：「详情的数据来源不许出现内部 id（如 alternative-fear-greed）」。名字只认
    // 来源注册表（一处定义），不另造词表；注册表里没有的老 id 原样给出，由界面标「未登记的来源」。
    const registered = getSource('alternative-fear-greed')
    expect(registered?.displayName).toBeTruthy()
    const service = createAnalysisTimelineService({
      timeZone: () => 'Asia/Shanghai',
      repository: {
        getRun: vi.fn(() => ({ id: 'mi-ar-src', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null, queuedAt: '2026-09-28T00:00:00.000Z', startedAt: null, completedAt: null, snapshotId: 'mi-es-src' })),
        getSnapshot: vi.fn(() => ({ id: 'mi-es-src', eventGroupId: 'mi-eg-1', createdAt: '2026-09-28T00:00:00.000Z', asOf: '2026-09-28T00:00:00.000Z', dataCutoff: '2026-09-28T00:00:00.000Z', snapshotHash: 'h', facts: [], missingDomains: [], caveats: [], change: undefined,
          evidenceRefs: [
            { evidenceRefId: 'er-1', sourceId: 'alternative-fear-greed', sourceLabel: 'alternative-fear-greed', occurredAt: '2026-09-28T00:00:00.000Z' },
            { evidenceRefId: 'er-2', sourceId: 'retired-source-x', sourceLabel: 'retired-source-x', occurredAt: '2026-09-28T00:00:00.000Z' }
          ] })),
        listSnapshots: vi.fn(() => []),
        getSummary: vi.fn(() => ({ id: 'mi-as-src', eventAssessment: 'a' })),
        getSummaryForRun: vi.fn(() => ({ id: 'mi-as-src' })),
        listPredictions: vi.fn(() => [])
      } as never
    })
    const sources = service.getAnalysisRun('mi-ar-src').dataSources ?? []
    expect(sources).toContainEqual({ sourceId: 'alternative-fear-greed', label: registered!.displayName, registered: true })
    // 未登记的不许静默丢，也不许假造名字：原样给出 id，界面负责说「未登记的来源」。
    expect(sources).toContainEqual({ sourceId: 'retired-source-x', label: 'retired-source-x', registered: false })
  })
})

describe('日报那一行（架构师 2026-12-04 签的契约）', () => {
  const ready = { periodId: 'default', date: '2026-12-04', status: 'ready' as const, completedAt: '2026-12-04T00:30:00.000Z' }

  it('has no group and no run — the identity is the briefing ref, never a fake group id', () => {
    const row = rendererBriefingEntryOf(ready)
    expect(row.eventGroupId).toBeNull()
    expect(row.analysisRunId).toBeNull()
    expect(row.briefingRef).toEqual({ editionDate: '2026-12-04', periodId: 'default' })
    // 造一个 `briefing:<日期>:<期号>` 当组 id 就会被这条钉住。
    expect(row.eventGroupId).not.toBe('briefing:2026-12-04:default')
  })

  it('emits one row per edition: regenerating the same edition keeps the same id', () => {
    // 一期一条：同一天重新生成必须落回同一行（行 id 由日期+期号决定），不新增行。
    expect(rendererBriefingEntryOf(ready).id).toBe(rendererBriefingEntryOf({ ...ready, completedAt: '2026-12-04T01:00:00.000Z' }).id)
  })

  it('carries the failure code as a code, so the reader sentence comes from the briefing copy table', () => {
    const failed = rendererBriefingEntryOf({ periodId: 'default', date: '2026-12-04', status: 'failed', failedReason: 'model-not-ready', completedAt: '2026-12-04T00:30:00.000Z' })
    expect(failed.status).toBe('failed')
    expect(failed.failureCode).toBe('model-not-ready')
    expect(rendererBriefingEntryOf(ready).failureCode).toBeNull()
  })
})
