import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createStandardMonthPageReader } from '@capabilities/event-watch'
import { eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { ensureCalendarStandardTables, upsertCalendarStandardRow }
  from '@capabilities/event-watch'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import {
  calendarTableNotificationSentence, registerCalendarNotificationAuthorPort,
  registerCalendarNotificationCopyPort, resetCalendarPortsForTest
} from '@capabilities/event-watch'
import { wireMacroCalendarEventInterpretation } from '@capabilities/event-watch'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})


/**
 * **解读推送也要署谁**（Chief 2026-12-15，第 W119 单）。
 *
 * 现场：`buildCalendarInterpretationRequest` 的 `sourceAgentId` 是可选入参，而唯一调用点
 * （`service/wiring/calendarInterpretation.ts` 的 `onReady`）**从不传**——解读推送整条没有作者，
 * 读者在手机上回复它，问题落到平台默认角色，而不是写这段解读的丑牛。
 *
 * 这不是「写死退役 id」，是「一条都没署」，所以判据也不一样：
 * - 署的必须是角色表里辰龙那行（`notificationAuthorOf('macro-calendar')`），与播报那两处同一来源；
 * - 取不到就不发（与播报同一路），并留一行具名日志——这条路既有记法就是
 *   `deps.log(level, 'MI_…', fields)`，不另造记录形状。
 *
 * 取不到那一支要把取口打成空，所以单独一个文件：同一份里把角色置空会把另一例也一起改掉。
 */
const authorSpy = vi.hoisted(() => ({ author: undefined as string | undefined }))

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => authorSpy.author })
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => resetCalendarPortsForTest())

const realUuid = 'd28e7739-bd56-45b8-9e87-3fcba5903141'
const now = '2026-12-15T13:06:00.000Z'

function harness() {
  const calendar = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(calendar as never, (sql) => calendar.exec(sql))
  ensureCalendarStandardTables(calendar)
  upsertCalendarStandardRow(calendar, {
    countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-11',
    firstScheduledDate: '2026-12-10', scheduledDate: '2026-12-10', timePrecision: 'date',
    status: 'published', valuesJson: '{"actual":"2.88810"}', valueState: 'present', importance: 'high',
    sourceProviderId: 'macro-calendar-bls', sourceEventId: 'US.CORE_CPI.RELEASE.2026-M11',
    parserVersion: 'official-standard-rows-v1',
    observedAt: '2026-12-12T18:13:02.649Z', firstSeenAt: '2026-11-15T21:18:26.907Z'
  })
  const hall = new DatabaseSync(':memory:')
  createWorkLogStoreCore(hall)
  const reader = createStandardMonthPageReader({ database: calendar, resolveTitle: (row) => row.metricKey })
  const submit = vi.fn(async (_request: unknown) => ({ kind: 'accepted' as const }))
  const log = vi.fn()
  const invoke = (async () => ({
    ok: true as const, output: { text: '核心通胀同比继续回落，方向与官方公布一致，后续看核心分项。' },
    providerId: 'p', modelId: 'm', trace: { taskId: 't', durationMs: 1 }
  })) as unknown as StructuredModelInvocationService['invoke']
  const resolveDshRuntime = async () => ({
    port: {
      invoke: async () => ({
        outcome: { state: 'completed' as const, runId: 'run-1', text: '核心通胀同比继续回落，方向与官方公布一致，后续看核心分项。' },
        runId: 'run-1', mode: 'terminal' as const, fieldNames: ['output'], replayed: false
      }),
      startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })
    },
    botId: 'session-ox'
  })

  const service = wireMacroCalendarEventInterpretation({
    repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: () => [] } as never,
    database: calendar, invoke, resolveDshRuntime, now: () => now, log,
    workLogWrites: eventWatchWorkLogWritePoints,
    createWorkLogWrites: () => eventWatchWorkLogWritePoints,
    submitNotification: submit,
    queryEventByKey: reader.queryEventByKey
  })
  return { calendar, service, submit, log }
}

describe('解读推送：署谁', () => {
  it('署辰龙那行（与播报同一来源），不是空、也不是退役/默认角色', async () => {
    authorSpy.author = 'zodiac-dragon'
    const h = harness()
    const view = await h.service.request({ eventKey: realUuid, locale: 'zh-CN' })
    expect(view.state).toBe('ready')
    expect(h.submit).toHaveBeenCalledTimes(1)
    expect((h.submit.mock.calls[0]![0] as { sourceAgentId?: string }).sourceAgentId).toBe('zodiac-dragon')
    h.calendar.close()
  })

  it('取不到作者 → 不发，并留一行具名日志（不回落默认角色）', async () => {
    authorSpy.author = undefined
    const h = harness()
    const view = await h.service.request({ eventKey: realUuid, locale: 'zh-CN' })
    // 稿子照样出来（推不出去不影响出稿），只是不提交。
    expect(view.state).toBe('ready')
    expect(h.submit, '没有作者就不许把回复交给默认角色').not.toHaveBeenCalled()
    expect(h.log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_INTERPRETATION_AUTHOR_MISSING',
      expect.objectContaining({ eventKey: realUuid }))
    h.calendar.close()
  })
})
