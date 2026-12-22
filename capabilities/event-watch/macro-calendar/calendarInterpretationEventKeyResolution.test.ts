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
import { calendarInterpretationDataKey }
  from '@capabilities/event-watch'
import { readCalendarInterpretation }
  from '@capabilities/event-watch'
import {
  calendarTableNotificationSentence, registerCalendarNotificationAuthorPort,
  registerCalendarNotificationCopyPort, resetCalendarPortsForTest, wireMacroCalendarEventInterpretation
} from '@capabilities/event-watch'

beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => 'zodiac-dragon' })
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => resetCalendarPortsForTest())


configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})


/**
 * **读者只有事件键时，点一次按钮真的能出稿**（2026-12-13 真机）。
 *
 * 端到端串的是真实的三段：标准表 → 月页读口（`queryEventByKey`，与月格同一份名称/单位/覆盖层）
 * → 解读服务（反查出这一期的事实 → 同一个 `generate` → 同一个 `onReady` 写殿行/推送/`delivered`）。
 *
 * 用例里的 UUID 取自真机日志那一行 `eventKey:"d28e7739-…"`，对应真库
 * `US | US.CORE_CPI.NSA.YOY | 2026-11 | 2026-12-10`；`revisions` 侧故意给空——真库里 CPI 这一条
 * 就只有标准表行，能生成全靠反查。红证：把服务里的反查摘掉 → 请求返回 absent，推送 0 次。
 */
const realUuid = 'd28e7739-bd56-45b8-9e87-3fcba5903141'
const now = '2026-12-13T02:00:00.000Z'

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
    // revisions 里没有这一条（真库 CPI 就是）：解析全靠反查标准表。
    repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: () => [] } as never,
    database: calendar, invoke, resolveDshRuntime, now: () => now,
    workLogWrites: eventWatchWorkLogWritePoints,
    createWorkLogWrites: () => eventWatchWorkLogWritePoints,
    submitNotification: submit,
    queryEventByKey: reader.queryEventByKey
  })
  return { calendar, hall, reader, service, submit }
}

describe('只有 UUID：反查标准表 → 生成 → 殿行/推送/delivered', () => {
  it('点一次：出稿写库（键是那个 UUID、值来自标准表这一期）、推送一次、殿里一行', async () => {
    const h = harness()
    const event = h.reader.queryEventByKey({ eventKey: realUuid, locale: 'zh', asOf: now })
    expect(event, '标准表里要有这一条（真库事实）').toBeTruthy()
    const view = await h.service.request({ eventKey: realUuid, locale: 'zh-CN' })
    expect(view.state).toBe('ready')

    // ① 解读落在读者按下的那个键上，值取自标准表这一期（不是空跑一段通用话）。
    const dataKey = calendarInterpretationDataKey({ actual: event!.providerActual?.displayValue })
    const row = readCalendarInterpretation(h.calendar, { eventKey: realUuid, dataKey, locale: 'zh-CN' })
    expect(row?.state).toBe('ready')
    expect(row?.text).toContain('核心通胀')

    // ② 手机提交一次（同一条 onReady 链）。
    expect(h.submit).toHaveBeenCalledTimes(1)

    // ③ 殿里一行（写进殿读的那个库）。
    const rows = h.hall.prepare('select work_key from agent_hall_work_log where work_key = ?')
      .all(`interpretation:${realUuid}`) as Array<{ work_key: string }>
    expect(rows.length).toBe(1)

    // ④ `delivered` 已写（抽屉第一块与手机逐字一致）。
    expect(row?.delivered?.body).toBeTruthy()
    h.calendar.close(); h.hall.close()
  })
})
