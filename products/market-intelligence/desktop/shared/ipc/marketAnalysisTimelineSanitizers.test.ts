import { describe, expect, it } from 'vitest'

import { sanitizeDetail, sanitizePage } from './marketAnalysisTimelineSanitizers'
import type { MarketAnalysisTimelineEntry } from './marketAnalysisTimelineViews'

/**
 * 详情白名单的**精确键集**：多一个没登记的键，整条记录会被判成不可读。
 *
 * 2026-11-28 的事故就是这个形状：详情新增了 `triggerEvidence`（触发依据）与 `dataSources`
 * （数据来源），而 `sanitizeRun` 的可选键清单没跟着登记。主进程返回得完全正确，渲染层却把整条
 * 详情判成「读取失败」，界面上「分析详情」与「最新 AI 结论」两个面板同时报错——看起来像网络问题，
 * 实际是一次漏登记。
 *
 * 所以这里的判据不是「能读到」，而是三件事同时成立：
 * 1. 带了新键仍然是 `available`（漏登记的现场）；
 * 2. 新键的值真的被读出来（不是被当成噪音丢掉）；
 * 3. 带一个**真的**不认识的键仍然判不可读——修法不是「允许任意多余键」。
 */
const at = '2026-11-28T10:02:45.000Z'

const entry = {
  analysisRunId: 'mi-ar-1',
  eventGroupId: 'mi-eg-1',
  summaryRef: 'mi-as-1'
} as unknown as MarketAnalysisTimelineEntry

const run = {
  id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded',
  failureCode: null, queuedAt: at, startedAt: at, completedAt: at, asOf: at, dataCutoff: at, evidenceCount: 3
}

const summary = {
  id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [], createdAt: at,
  eventAssessment: '偏空。'
}

describe('详情白名单认得新增的可选键', () => {
  it('keeps a run that carries the trigger basis and the data sources', () => {
    const detail = sanitizeDetail(entry, {
      ...run,
      triggerEvidence: { ruleId: 'move', values: { observedPct: -0.92, thresholdPct: 0.75 } },
      dataSources: [{ sourceId: 'binance-spot', label: 'Binance 现货' }]
    }, summary, [])

    expect(detail).toBeDefined()
    expect(detail!.detail.run.triggerEvidence).toEqual({ ruleId: 'move', values: { observedPct: -0.92, thresholdPct: 0.75 } })
    // 老载荷没有 `registered` 键 → 按「没登记」处理（宁可标出来，也不默认它登记过）。
    expect(detail!.detail.run.dataSources).toEqual([{ sourceId: 'binance-spot', label: 'Binance 现货', registered: false }])
  })

  it('keeps a summary whose catalyst names the calendar event it points at', () => {
    // 写入侧契约允许 `nextCatalysts[].calendarEventKey`（模型指向日历上某一场时写）；
    // 渲染侧对这一段曾是精确键集，多这一个键就把整份摘要判死 → 卡片整片「读取失败」。
    // 真库那条 15:17 的摘要就是这么坏的（catalyst 带了 calendarEventKey）。
    const detail = sanitizeDetail(entry, run, {
      ...summary,
      nextCatalysts: [{ statement: '关注下一次 CPI 发布。', evidenceRefIds: ['mi-ev-market-move'], calendarEventKey: 'US.CPI.RELEASE.2026-M08' }]
    }, [])
    expect(detail).toBeDefined()
    expect(detail!.detail.summary?.nextCatalysts).toEqual([{ statement: '关注下一次 CPI 发布。' }])
  })

  it('still refuses a field nobody declared', () => {
    // 反向：修法不是「允许任意多余键」。真·陌生的键仍要判不可读，否则白名单就形同虚设。
    expect(sanitizeDetail(entry, { ...run, notAField: 1 }, summary, [])).toBeUndefined()
  })

  it('refuses a wrongly shaped trigger basis instead of failing the whole detail', () => {
    // 形状不对就当它没带（这一屏不显示判据），但不连累整条详情。
    const detail = sanitizeDetail(entry, { ...run, triggerEvidence: { ruleId: 42, values: 'nope' } }, summary, [])
    expect(detail).toBeDefined()
    expect(detail!.detail.run.triggerEvidence).toBeUndefined()
  })
})

/**
 * 失败详情（用户 2026-11-30）：`failure_detail_code` 必须到得了界面。
 *
 * 这条链上漏一处就整条详情读不出来（上面的 2026-11-28 事故），所以判据同样是三件事：
 * 带新键仍 `available`、值真的读出来、失败行没有摘要也能读。
 */
describe('失败详情把具名原因带出来', () => {
  const failedEntry = {
    analysisRunId: 'mi-ar-2',
    eventGroupId: 'mi-eg-1',
    summaryRef: null,
    status: 'failed'
  } as unknown as MarketAnalysisTimelineEntry

  const failedRun = {
    ...run,
    id: 'mi-ar-2',
    status: 'failed',
    failureCode: 'analysis-invalid-output-schema',
    failureDetailCode: 'shape:knownFacts'
  }

  it('keeps the failure detail code on the run', () => {
    const detail = sanitizeDetail(failedEntry, failedRun, undefined, [])
    expect(detail).toBeDefined()
    expect(detail!.detail.run.failureDetailCode).toBe('shape:knownFacts')
  })

  it('reads a failed run that never had a summary', () => {
    const detail = sanitizeDetail(failedEntry, failedRun, undefined, [])
    expect(detail).toBeDefined()
    // 没有摘要就是没有：界面按这一档换成「失败详情」，不是把整条判成读不到。
    expect(detail!.detail.summary).toBeNull()
    expect(detail!.detail.predictions).toEqual([])
  })

  it('drops a non-text detail instead of failing the whole detail', () => {
    const detail = sanitizeDetail(failedEntry, { ...failedRun, failureDetailCode: 42 }, undefined, [])
    expect(detail).toBeDefined()
    expect(detail!.detail.run.failureDetailCode).toBeUndefined()
  })
})
/**
 * 徽记来源（R44）：时间轴行与详情运行都带 `moduleId`，三态必须原样过白名单。
 *
 * 这里是精确键集，**新键漏登记＝整页读不出来**（2026-11-28 的现场）。所以判据三件事：
 * 带新键仍 `available`、值真的读出来（含 `null`）、脏值当「没带」而不是把整页判死。
 */
describe('徽记来源栏过白名单', () => {
  const row = {
    id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis',
    status: 'published', occurredAt: at, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成',
    safeExcerpt: null, version: 1, triggerStatus: null
  }

  it('keeps the module three-state and the run own trigger key on a row', () => {
    const page = sanitizePage({
      schemaVersion: 1,
      items: [
        { ...row, id: 'mi-tl-a', moduleId: 'capital', triggerKey: 'signal.capital.base' },
        { ...row, id: 'mi-tl-b', moduleId: null, triggerKey: 'manual.refresh' },
        { ...row, id: 'mi-tl-c' }
      ],
      nextCursor: null
    })
    expect(page).toBeDefined()
    const [value, blank, absent] = page!.page.items
    expect(value?.moduleId).toBe('capital')
    expect(value?.triggerKey).toBe('signal.capital.base')
    // null 是「新行没有模块归属」，原样留着；缺席是「没带」，字段不出现。
    expect(blank?.moduleId).toBeNull()
    expect(Object.prototype.hasOwnProperty.call(blank, 'moduleId')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(absent, 'moduleId')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(absent, 'triggerKey')).toBe(false)
  })

  it('drops a wrongly shaped module instead of judging the whole page unreadable', () => {
    const page = sanitizePage({ schemaVersion: 1, items: [{ ...row, moduleId: 42, triggerKey: 7 }], nextCursor: null })
    expect(page).toBeDefined()
    expect(page!.page.items[0]).toBeDefined()
    expect(Object.prototype.hasOwnProperty.call(page!.page.items[0], 'moduleId')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(page!.page.items[0], 'triggerKey')).toBe(false)
  })

  it('reads the module off the run behind a detail', () => {
    const detail = sanitizeDetail(entry, { ...run, moduleId: 'open-interest' }, summary, [])
    expect(detail).toBeDefined()
    expect(detail!.detail.run.moduleId).toBe('open-interest')
    const blank = sanitizeDetail(entry, { ...run, moduleId: null }, summary, [])
    expect(blank!.detail.run.moduleId).toBeNull()
    const absent = sanitizeDetail(entry, run, summary, [])
    expect(Object.prototype.hasOwnProperty.call(absent!.detail.run, 'moduleId')).toBe(false)
  })
})

describe('时间轴页的可选键与服务端同源（2026-12-04 现场：多一个键整页判非法）', () => {
  const page = { schemaVersion: 1, items: [], nextCursor: null }

  it('accepts the briefings column the service now sends', () => {
    const result = sanitizePage({ ...page, briefings: [] })
    expect(result?.state).toBe('available')
    // 空数组＝这段确实没有日报；它和「读不到」不是一回事，后者根本没有这个键。
    expect(result?.page.briefings).toEqual([])
  })

  it('still refuses a page carrying a key nobody declared', () => {
    // 这条是反向：服务端哪天再加一个字段而这里没登记，整页就该被判非法——但**必须有人同步**，
    // 所以下面还有一条「服务端键集 ⊆ 渲染侧键集」的守卫（见 platform/ai/analysis-run/read/marketAnalysisTimelinePageFields.test.ts）。
    expect(sanitizePage({ ...page, somethingNew: 1 })).toBeUndefined()
  })
})

/**
 * 「请求被拒」那一栏（用户 2026-12-07）：整栏要么全认、要么整栏当没带。
 *
 * 反向：键集没登记 → 整页判死（上一笔 `narrativeSections` 就是这么把时间轴读没的）。
 */
describe('请求被拒那一栏', () => {
  const page = (refusals: unknown) => ({ schemaVersion: 1, items: [], nextCursor: null, refusals })
  const row = { id: 'mi-rr-1', occurredAt: '2026-12-07T09:40:00.000Z', triggerKey: 'manual.refresh', moduleId: 'market-state', reason: 'run-rejected', errorCode: 'analysis-run-rejected', sentenceKey: 'request-refusal:analysis-run-rejected' }

  it('accepts a page with the column, and keeps the rows', () => {
    const result = sanitizePage(page([row]))
    expect(result?.state).toBe('available')
    expect(result?.state === 'available' ? result.page.refusals : undefined).toEqual([row])
  })

  it('rejects the whole column when one row is malformed, instead of showing half', () => {
    expect(sanitizePage(page([row, { ...row, occurredAt: 'not-a-time' }]))).toBeUndefined()
    expect(sanitizePage(page([{ ...row, extra: 1 }]))).toBeUndefined()
  })

  it('treats an absent column as "no column", not as "no refusals"', () => {
    expect(sanitizePage({ schemaVersion: 1, items: [], nextCursor: null })?.state).toBe('available')
  })
})

/**
 * 播报尝试那一栏（复盘用，Chief 2026-12-09）：与已发布那一栏**分开**的一个键。
 *
 * 它承载失败那一条与失败码；一条坏行整栏当「读不到」，但**不许并进** `broadcasts`。
 */
describe('播报尝试那一栏', () => {
  const page = (broadcastAttempts: unknown) => ({ schemaVersion: 1, items: [], nextCursor: null, broadcastAttempts })
  const row = {
    id: 'broadcast:1:failed', occurredAt: '2026-12-04T12:32:30.000Z', triggerMode: 'manual',
    tier: 'manual', scheduledAt: '2026-12-04T13:30:00.000Z', itemCount: 12,
    items: ['ADP 就业人数', '非农就业人口', '失业率'],
    summary: '12/04 21:30 发布 · 还有 57 分钟', submitState: 'failed', failureCode: 'channel-rejected'
  }

  it('accepts the column and keeps the failed attempt with its reason', () => {
    const result = sanitizePage(page([row]))
    expect(result?.state).toBe('available')
    expect(result?.state === 'available' ? result.page.broadcastAttempts : undefined).toEqual([row])
    // 它没有并进「已发布」那一栏：后者这一页根本没带，页面载荷里也没有这个键。
    expect(Object.prototype.hasOwnProperty.call(result?.state === 'available' ? result.page : {}, 'broadcasts')).toBe(false)
  })

  it('keeps the column even when the same read carries published rows', () => {
    const result = sanitizePage({
      schemaVersion: 1, items: [], nextCursor: null,
      broadcasts: [], broadcastAttempts: [{ ...row, submitState: 'delivered', failureCode: null, summary: null }]
    })
    expect(result?.state).toBe('available')
    expect(result?.state === 'available' ? result.page.broadcastAttempts?.length : undefined).toBe(1)
  })

  it('rejects the whole column when one row is malformed, instead of showing half', () => {
    expect(sanitizePage(page([row, { ...row, occurredAt: 'not-a-time' }]))).toBeUndefined()
    expect(sanitizePage(page([{ ...row, submitState: 'unknown' }]))).toBeUndefined()
    expect(sanitizePage(page([{ ...row, extra: 1 }]))).toBeUndefined()
  })

  it('treats an absent column as "no column", not as "no attempts"', () => {
    const result = sanitizePage({ schemaVersion: 1, items: [], nextCursor: null })
    expect(result?.state).toBe('available')
    expect(Object.prototype.hasOwnProperty.call(result?.state === 'available' ? result.page : {}, 'broadcastAttempts')).toBe(false)
  })
})
