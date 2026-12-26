import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { MacroCalendarRevision } from '@capabilities/event-watch'
import {
  calendarTableNotificationSentence, configureCalendarInternalCandidateWriter, migrateMacroCalendarSchema,
  registerCalendarNotificationAuthorPort, registerCalendarNotificationCopyPort, resetCalendarPortsForTest,
  resetCalendarInternalCandidateWriterForTest, wireMacroCalendarEventInterpretation,
  type CalendarInternalCandidateInput
} from '@capabilities/event-watch'
import { backfillInterpretationHallRows } from './interpretation/calendarInterpretationHallBackfill'

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => 'zodiac-ox' })
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => {
  resetCalendarPortsForTest()
  resetCalendarInternalCandidateWriterForTest()
})

const eventKey = 'evt-cpi-uuid-1'
const now = '2026-12-26T16:00:00.000Z'
const scheduledAt = '2026-11-13T13:30:00.000Z'

function revision(): MacroCalendarRevision {
  return {
    revisionId: 'r-1', eventKey, releaseGroupKey: 'g', eventFamily: 'consumer-price-index',
    eventNameKey: 'cpi', countryCode: 'US', importanceGrade: 'high', periodKey: '2026-M10',
    lifecycleState: 'released', revisionKind: 'official-release', scheduledDate: '2026-11-13',
    scheduledAt, detectedAt: now, recordedAt: now,
    providerId: 'macro-calendar-bls', descriptorId: 'd', sourceUrl: 'u', evidenceHash: 'e',
    evidenceRefs: [], snapshotHash: 's', parserVersion: 'v', caveats: [],
    actual: { displayValue: '3.2%' }, previous: { displayValue: '3.0%' }
  } as MacroCalendarRevision
}

function harness(input: Readonly<{
  eventReadable?: boolean
  log?: ReturnType<typeof vi.fn>
  includeEvent?: boolean
  importanceGrade?: 'high' | 'medium' | 'low'
  actual?: string
  previous?: string
  consensus?: string | null
}> = {}) {
  const actual = input.actual ?? '3.4%'
  const previous = input.previous ?? '3.0%'
  const consensus = input.consensus === null ? undefined : (input.consensus ?? '3.1%')
  const effectiveRevision = {
    ...revision(),
    ...(input.importanceGrade === undefined ? {} : { importanceGrade: input.importanceGrade }),
    ...(actual.trim() === '' ? { actual: undefined } : { actual: { displayValue: actual } }),
    ...(previous.trim() === '' ? { previous: undefined } : { previous: { displayValue: previous } }),
    ...(consensus === undefined || consensus.trim() === ''
      ? { consensus: undefined } : { consensus: { displayValue: consensus } })
  } as MacroCalendarRevision
  const calendar = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(calendar as never, (sql) => calendar.exec(sql))
  const text = '美国 10 月 CPI 同比 3.2%，高于预期 3.1%，也高于前值 3.0%。'
  const invoke = (async () => ({ ok: true as const, output: { text }, providerId: 'p', modelId: 'm',
    trace: { taskId: 't', durationMs: 1 } })) as unknown as StructuredModelInvocationService['invoke']
  const resolveDshRuntime = async () => ({
    port: {
      invoke: async () => ({
        outcome: { state: 'completed' as const, runId: 'run-1', text },
        runId: 'run-1', mode: 'terminal' as const, fieldNames: ['output'], replayed: false
      }),
      startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-fresh' })
    },
    botId: 'session-ox'
  })
  const service = wireMacroCalendarEventInterpretation({
    repository: {
      getEffectiveEventAsOf: () => effectiveRevision,
      listEffectiveMonthAsOf: () => []
    } as never,
    database: calendar, invoke, resolveDshRuntime,
    now: () => now,
    workLogWrites: { interpretationRecorded: () => true },
    ...(input.log === undefined ? {} : { log: input.log as never }),
    ...(input.includeEvent === false ? {} : {
      queryEventByKey: () => ({
        scheduledAt, eventNameKey: 'US.CPI.SA.YOY', periodKey: '2026-10',
        title: 'CPI 年率', countryCode: 'US', source: 'BLS', sourceObservedAt: now,
        providerActual: { displayValue: actual }, providerPrevious: { displayValue: previous },
        ...(consensus === undefined ? {} : { consensus: { displayValue: consensus } })
      }) as never
    })
  })
  return { calendar, service, text }
}

function collectCandidateCalls(): CalendarInternalCandidateInput[] {
  const calls: CalendarInternalCandidateInput[] = []
  configureCalendarInternalCandidateWriter((input) => {
    calls.push(input)
    return { ok: true, candidate: { id: 'cand-1', status: 'pending_gate' }, idempotent: false }
  })
  return calls
}

describe('发布后解读 → 观点池候选（§9.45.3 / §9.46.1 事实自动档）', () => {
  it('zh-CN ready 即投一张观点卡：原样正文 + 幂等键 + 署名/角色/时间', async () => {
    const h = harness()
    const calls: CalendarInternalCandidateInput[] = []
    configureCalendarInternalCandidateWriter((input) => {
      calls.push(input)
      return { ok: true, candidate: { id: 'cand-1', status: 'pending_gate' }, idempotent: false }
    })
    const result = await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(result.state).toBe('ready')
    expect(calls).toHaveLength(1)
    const row = h.calendar.prepare(`select data_key, text, generated_at from mi_macro_calendar_event_interpretation
      where event_key = ? and locale = 'zh-CN' and generation = 1`).get(eventKey) as
      { data_key: string; text: string; generated_at: string }
    expect(calls[0]).toEqual({
      pool: 'view',
      contentKind: 'text',
      text: h.text,
      sourceKind: 'analysis',
      sourceRef: `calendar-interpretation:${eventKey}:${row.data_key}:zh-CN`,
      sourceLabel: '丑牛 · 事件监听台',
      sourcePublishedAt: Date.parse(row.generated_at),
      providerKind: 'agent',
      providerId: 'zodiac-ox',
      providerLabel: '丑牛 · 事件监听台',
      eventAt: Date.parse(scheduledAt),
      idempotencyKey: `calendar-interpretation:${eventKey}:${row.data_key}:zh-CN`
    })
    // 不改写正文：候选文本与库里 ready 正文逐字相等。
    expect(calls[0]!.text).toBe(row.text)
  })

  it('低/中重要级即使越过意外阈值也不送；高重要级但未过既有 surprise 阈值也不送', async () => {
    for (const importanceGrade of ['medium', 'low'] as const) {
      const calls = collectCandidateCalls()
      const h = harness({ importanceGrade, actual: '5.0%', consensus: '3.0%' })
      await h.service.request({ eventKey, locale: 'zh-CN' })
      expect(calls, importanceGrade).toHaveLength(0)
    }
    const nearCalls = collectCandidateCalls()
    const near = harness({ importanceGrade: 'high', actual: '3.2%', consensus: '3.1%' })
    expect((await near.service.request({ eventKey, locale: 'zh-CN' })).state).toBe('ready')
    expect(nearCalls, '3.2 vs 3.1 = 0.1pp < 0.2pp 阈值').toHaveLength(0)
  })

  it('无共识 / 不可比 / inline 都不送（高重要级也一样）', async () => {
    const cases: Array<{ label: string; consensus: string | null; actual?: string }> = [
      { label: 'missing-consensus', consensus: null },
      { label: 'not-comparable', consensus: '3.1K', actual: '3.4%' },
      { label: 'inline', consensus: '3.4%', actual: '3.4%' }
    ]
    for (const entry of cases) {
      const calls = collectCandidateCalls()
      const h = harness({
        importanceGrade: 'high',
        ...(entry.actual === undefined ? {} : { actual: entry.actual }),
        consensus: entry.consensus
      })
      const result = await h.service.request({ eventKey, locale: 'zh-CN' })
      expect(result.state, entry.label).toBe('ready')
      expect(calls, entry.label).toHaveLength(0)
    }
  })

  it('en-US ready 不另投', async () => {
    const h = harness()
    const writer = vi.fn(() => ({ ok: true as const, candidate: { id: 'c', status: 'pending_gate' }, idempotent: false }))
    configureCalendarInternalCandidateWriter(writer)
    const result = await h.service.request({ eventKey, locale: 'en-US' })
    expect(result.state).toBe('ready')
    expect(writer).not.toHaveBeenCalled()
  })

  it('重生成仍用同一个幂等键（不含 generation），不因换版重复投', async () => {
    const h = harness()
    const calls: CalendarInternalCandidateInput[] = []
    configureCalendarInternalCandidateWriter((input) => {
      calls.push(input)
      return { ok: true, candidate: { id: 'cand-1', status: 'pending_gate' }, idempotent: calls.length > 1 }
    })
    await h.service.request({ eventKey, locale: 'zh-CN' })
    await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.idempotencyKey).toBe(calls[1]!.idempotencyKey)
    expect(calls[0]!.sourceRef).toBe(calls[1]!.sourceRef)
  })

  it('已有 ready 行（旧记录）的补生成命中缓存，不重投；旧 ox.aiAction 殿行回填也不投', async () => {
    const h = harness()
    const writer = vi.fn(() => ({ ok: true as const, candidate: { id: 'c', status: 'pending_gate' }, idempotent: false }))
    configureCalendarInternalCandidateWriter(writer)
    await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(writer).toHaveBeenCalledTimes(1)
    // 补生成/旧记录：同一份数据已有 ready → 生成器缓存命中 → onReady 带 cached=true → 不重投。
    await h.service.backfill({ eventKey, locale: 'zh-CN' })
    expect(writer).toHaveBeenCalledTimes(1)
    // 旧 ox.aiAction 的殿行来自旧记录回填，回填只写殿行、不产生候选。
    const hallWrites: Array<Record<string, unknown>> = []
    backfillInterpretationHallRows({
      read: h.calendar,
      write: { interpretationRecorded: (entry) => { hallWrites.push(entry as never); return true } }
    })
    expect(hallWrites.length).toBeGreaterThan(0)
    expect(writer).toHaveBeenCalledTimes(1)
  })

  it('读不到事件 scheduledAt 时 eventAt 退回 generatedAt', async () => {
    const h = harness({ includeEvent: false })
    const calls: CalendarInternalCandidateInput[] = []
    configureCalendarInternalCandidateWriter((input) => {
      calls.push(input)
      return { ok: true, candidate: { id: 'c', status: 'pending_gate' } }
    })
    const result = await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(result.state).toBe('ready')
    expect(calls[0]!.eventAt).toBe(Date.parse(now))
    expect(calls[0]!.sourcePublishedAt).toBe(Date.parse(now))
  })

  it('候选写失败只记日志，不改写解读 ready 结果', async () => {
    const log = vi.fn()
    const h = harness({ log })
    configureCalendarInternalCandidateWriter(() => { throw new Error('candidate store down') })
    const result = await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(result.state).toBe('ready')
    await vi.waitFor(() => {
      expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_CANDIDATE_WRITE_FAILED', expect.objectContaining({
        pool: 'view', reason: 'threw', detail: 'candidate store down'
      }))
    })
    const row = h.calendar.prepare(`select state, text from mi_macro_calendar_event_interpretation where event_key = ?`).get(eventKey) as
      { state: string; text: string }
    expect(row).toEqual({ state: 'ready', text: h.text })
  })
})
