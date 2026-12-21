import { DatabaseSync } from 'node:sqlite'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import { createStandardMonthPageReader } from '@capabilities/event-watch'
import { eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { ensureCalendarStandardTables, upsertCalendarStandardRow }
  from '@capabilities/event-watch'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import { readCalendarInterpretation }
  from '@capabilities/event-watch'
import {
  registerCalendarNotificationAuthorPort, registerCalendarNotificationCopyPort,
  resetCalendarPortsForTest, wireMacroCalendarEventInterpretation
} from '@capabilities/event-watch'

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => 'zodiac-dragon' })
  // 文案表缺句：copy port 返回空串，等价于表里没有这一句。
  registerCalendarNotificationCopyPort({ sentence: () => '' })
})
afterEach(() => resetCalendarPortsForTest())


configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})


/**
 * **文案表取不到句子时：零提交 + 一行具名日志**（2026-12-13 真机 `notification.copy-missing`）。
 *
 * 现场：解读出来了、殿行写了，手机没有——平台回 `copy-missing` 把整条丢掉。以前的形状是
 * 「照提交一份空/半份 copy，换一个被拒的回执」：读者没收到、日志里只有平台那一行，看不出缺哪句。
 * 现在的口径：**取不到成品就不提交**，自己在源头留一行 `MI_CALENDAR_INTERPRETATION_COPY_MISSING`，
 * 带事件键与语言。
 *
 * 这个用例把文案表取句打成空串（等价于「表里没这一句」），断言提交次数为 0。
 * 红证：把渲染里「标题或理由为空就不产出」那道判据去掉 → 空标题的 copy 会被提交，① 红。
 */
const realUuid = 'd28e7739-bd56-45b8-9e87-3fcba5903141'
const now = '2026-12-13T13:06:00.000Z'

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
  // 解读正文自 2026-12-15 起由 DSH 丑牛写（用户：改走 DSH 丑牛）。这条用例给一个「秒回正文」的
  // 假端口；产品侧模型服务那个假 invoke 仍然传（装配签名留着它），但这条链一次都不会碰它。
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

describe('取不到成品：不提交、留一行具名日志', () => {
  it('文案表取不到句子 → 零提交 + MI_CALENDAR_INTERPRETATION_COPY_MISSING（带事件键与语言）', async () => {
    const h = harness()
    const view = await h.service.request({ eventKey: realUuid, locale: 'zh-CN' })
    // 稿子照样出来（推不出去不影响出稿），只是不提交。
    expect(view.state).toBe('ready')
    expect(h.submit, '空/半份 copy 不许交给平台').not.toHaveBeenCalled()
    expect(h.log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_INTERPRETATION_COPY_MISSING',
      expect.objectContaining({ eventKey: realUuid, language: 'zh-CN' }))
    // 没推成 → 没有「客户收到的那一份」，抽屉那块整块不画（不是空串）。
    const row = h.calendar.prepare(`select delivered_json from mi_macro_calendar_event_interpretation
      where event_key = ?`).get(realUuid) as { delivered_json: string | null } | undefined
    expect(row?.delivered_json ?? null).toBeNull()
    h.calendar.close()
  })
})
