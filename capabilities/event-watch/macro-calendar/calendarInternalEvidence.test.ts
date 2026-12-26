import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { MacroCalendarRevision } from '@capabilities/event-watch'
import {
  calendarEventKeyOfIdentity, calendarTableNotificationSentence, configureEventWatchInternalEvidencePort,
  eventWatchReadPorts, migrateMacroCalendarSchema, registerCalendarNotificationAuthorPort,
  registerCalendarNotificationCopyPort, resetCalendarPortsForTest, wireMacroCalendarEventInterpretation
} from '@capabilities/event-watch'
import { createCalendarBroadcastEvidenceReader } from './calendarInternalEvidence'

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => 'zodiac-ox' })
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => {
  resetCalendarPortsForTest()
  configureEventWatchInternalEvidencePort(undefined)
})

const eventKey = 'evt-cpi-uuid-evidence'
const now = '2026-12-26T16:00:00.000Z'
const scheduledAt = '2026-11-13T13:30:00.000Z'
const text = '美国 10 月 CPI 同比 3.2%，高于预期 3.1%。'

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

function eventOf(actual: string) {
  return {
    scheduledAt, eventNameKey: 'US.CPI.SA.YOY', periodKey: '2026-10',
    title: 'CPI 年率', countryCode: 'US', source: 'BLS', sourceObservedAt: now,
    providerActual: { displayValue: actual }, providerPrevious: { displayValue: '3.0%' }
  } as never
}

function interpretationHarness() {
  const calendar = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(calendar as never, (sql) => calendar.exec(sql))
  const invoke = (async () => ({ ok: true as const, output: { text }, providerId: 'p', modelId: 'm',
    trace: { taskId: 't', durationMs: 1 } })) as unknown as StructuredModelInvocationService['invoke']
  let currentActual = '3.2%'
  let eventReadable = true
  const service = wireMacroCalendarEventInterpretation({
    repository: { getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: () => [] } as never,
    database: calendar, invoke,
    resolveDshRuntime: async () => ({
      port: {
        invoke: async () => ({
          outcome: { state: 'completed' as const, runId: 'run-1', text },
          runId: 'run-1', mode: 'terminal' as const, fieldNames: ['output'], replayed: false
        }),
        startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-fresh' })
      },
      botId: 'session-ox'
    }),
    now: () => now,
    workLogWrites: { interpretationRecorded: () => true },
    queryEventByKey: () => eventReadable ? eventOf(currentActual) : undefined
  })
  return {
    calendar, service,
    setActual: (actual: string) => { currentActual = actual },
    setEventReadable: (readable: boolean) => { eventReadable = readable }
  }
}

async function readyDataKey(h: ReturnType<typeof interpretationHarness>): Promise<string> {
  const result = await h.service.request({ eventKey, locale: 'zh-CN' })
  expect(result.state).toBe('ready')
  const row = h.calendar.prepare(`select data_key, snapshot_hash from mi_macro_calendar_event_interpretation
    where event_key = ? and locale = 'zh-CN'`).get(eventKey) as { data_key: string; snapshot_hash: string }
  return row.data_key
}

describe('calendar-interpretation 证据：重建信封、重算 hash 比对', () => {
  it('装配后的公开读口 eventWatchReadPorts 已绑定：we-media 经 readPorts.get(event-watch) 可读到 ok', async () => {
    const h = interpretationHarness()
    const dataKey = await readyDataKey(h)
    await expect(eventWatchReadPorts.readCalendarInterpretationEvidence({
      eventKey, dataKey, locale: 'zh-CN'
    })).resolves.toMatchObject({ status: 'ok', content: text })
  })

  it('行 ready + 当前事件 facts 重建信封 hash 一致 → ok（正文原样 + 信封数据）', async () => {
    const h = interpretationHarness()
    const dataKey = await readyDataKey(h)
    const evidence = h.service.evidence({ eventKey, dataKey, locale: 'zh-CN' })
    expect(evidence).toMatchObject({
      sourceRef: `calendar-interpretation:${eventKey}:${dataKey}:zh-CN`,
      status: 'ok', reason: null, title: expect.any(String), publishedAt: now,
      content: text, fetchedAt: now
    })
    const row = h.calendar.prepare(`select snapshot_hash from mi_macro_calendar_event_interpretation
      where event_key = ? and data_key = ? and locale = 'zh-CN'`).get(eventKey, dataKey) as { snapshot_hash: string }
    expect(evidence.data).toMatchObject({
      kind: 'calendar-interpretation', eventKey, dataKey, locale: 'zh-CN',
      snapshotHash: row.snapshot_hash, generatedAt: now,
      values: { actual: '3.2%', previous: '3.0%' }
    })
    expect((evidence.data as { envelope: { event: { key: string } } }).envelope.event.key).toBe(eventKey)
  })

  it('当前事件 facts 变了（重建指纹不一致）→ failed/snapshot-hash-mismatch，不重算成新事实', async () => {
    const h = interpretationHarness()
    const dataKey = await readyDataKey(h)
    h.setActual('3.4%')
    expect(h.service.evidence({ eventKey, dataKey, locale: 'zh-CN' })).toMatchObject({
      status: 'failed', reason: 'snapshot-hash-mismatch', content: null, data: null
    })
  })

  it('行缺失/非 ready → unavailable/not-found；事件 facts 读不到 → unavailable/snapshot-missing', async () => {
    const h = interpretationHarness()
    const dataKey = await readyDataKey(h)
    expect(h.service.evidence({ eventKey, dataKey: 'other-data-key', locale: 'zh-CN' })).toMatchObject({
      status: 'unavailable', reason: 'not-found', content: null, data: null
    })
    h.setEventReadable(false)
    expect(h.service.evidence({ eventKey, dataKey, locale: 'zh-CN' })).toMatchObject({
      status: 'unavailable', reason: 'snapshot-missing', content: null, data: null
    })
  })
})

describe('calendar-broadcast 证据：读事件/首发布快照（无分析指纹，不冒充）', () => {
  const metricKey = 'US.CPI.SA.YOY'
  const identityKey = `US|${metricKey}|2026-M10|2026-11-13`
  const derivedKey = calendarEventKeyOfIdentity({
    countryCode: 'US', metricKey, periodKey: '2026-M10', firstScheduledDate: '2026-11-13'
  })

  function broadcastEvent() {
    return {
      eventKey: derivedKey, observationKey: identityKey, title: 'CPI 年率', eventNameKey: metricKey,
      countryCode: 'US', periodKey: '2026-10', firstScheduledDate: '2026-11-13',
      scheduledAt, timePrecision: 'minute' as const, importance: 'high' as const,
      providerActual: { displayValue: '3.2%' }, providerPrevious: { displayValue: '3.0%' },
      consensus: { displayValue: '3.1%' },
      source: 'BLS', sourceObservedAt: now, coverage: 'available' as const
    } as never
  }

  it('eventKey 是播报稳定身份（国家|指标|期次|首发布日）也能解析到同一条事件 → ok', () => {
    const read = createCalendarBroadcastEvidenceReader({
      queryEventByKey: (input) => input.eventKey === derivedKey ? broadcastEvent() : undefined,
      now: () => now
    })
    const evidence = read({ eventKey: identityKey, scheduledAt })
    expect(evidence).toMatchObject({
      sourceRef: `calendar-broadcast:${identityKey}:${scheduledAt}`,
      status: 'ok', reason: null, title: 'CPI 年率', publishedAt: scheduledAt, fetchedAt: now
    })
    expect(evidence.content).toContain('CPI 年率')
    expect(evidence.content).toContain('期次：2026-10')
    expect(evidence.content).toContain('实际值：3.2%')
    expect(evidence.content).toContain('前值：3.0%')
    expect(evidence.content).toContain('机构预期：3.1%')
    const data = evidence.data as Record<string, unknown>
    expect(data).toMatchObject({
      kind: 'calendar-broadcast', eventKey: identityKey, scheduledAt, standardEventKey: derivedKey,
      actual: '3.2%', previous: '3.0%', consensus: '3.1%', source: 'BLS'
    })
    // 无分析快照指纹：不写 snapshotHash。
    expect(data).not.toHaveProperty('snapshotHash')
  })

  it('标准事件 UUID 也能直接读；事件缺失 → unavailable/not-found；查询抛错 → unavailable/archive-unavailable', () => {
    const read = createCalendarBroadcastEvidenceReader({
      queryEventByKey: (input) => input.eventKey === derivedKey ? broadcastEvent() : undefined,
      now: () => now
    })
    expect(read({ eventKey: derivedKey, scheduledAt }).status).toBe('ok')
    expect(read({ eventKey: 'evt-missing', scheduledAt })).toMatchObject({
      status: 'unavailable', reason: 'not-found', content: null, data: null
    })
    const throwing = createCalendarBroadcastEvidenceReader({
      queryEventByKey: () => { throw new Error('db gone') },
      now: () => now
    })
    expect(throwing({ eventKey: identityKey, scheduledAt })).toMatchObject({
      status: 'unavailable', reason: 'archive-unavailable', content: null, data: null
    })
  })
})

describe('公开读口 eventWatchReadPorts：未绑定回 archive-unavailable', () => {
  it('未绑定时两个证据函数如实回 unavailable/archive-unavailable', async () => {
    configureEventWatchInternalEvidencePort(undefined)
    await expect(eventWatchReadPorts.readCalendarInterpretationEvidence({
      eventKey: 'evt-1', dataKey: 'dk', locale: 'zh-CN'
    })).resolves.toMatchObject({
      sourceRef: 'calendar-interpretation:evt-1:dk:zh-CN',
      status: 'unavailable', reason: 'archive-unavailable', content: null, data: null
    })
    await expect(eventWatchReadPorts.readCalendarBroadcastEvidence({
      eventKey: 'evt-1', scheduledAt
    })).resolves.toMatchObject({
      sourceRef: `calendar-broadcast:evt-1:${scheduledAt}`,
      status: 'unavailable', reason: 'archive-unavailable', content: null, data: null
    })
  })
})
