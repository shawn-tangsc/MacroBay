import { DatabaseSync } from 'node:sqlite'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { MacroCalendarRevision } from '@capabilities/event-watch'
import { eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import { readCalendarInterpretation } from '@capabilities/event-watch'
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
 * **重生成与自动出稿走同一条链**（Chief 2026-12-13 硬要求）。
 *
 * 同一条链 = 服务里同一个 `generate` → 同一个 `onReady`（`wiring/calendarInterpretation.ts:77`）
 * 依次做三件：写殿行 / 推手机（全文，去重键带版本）/ 写 `delivered`。本用例用真实装配
 * （真库 + 真写点 + 假模型）连点两次，断言这四样都在；把 onReady 里的推送去掉一条 → 红。
 */
const eventKey = 'US.CPI.RELEASE.2026-M10'
const now = '2026-12-13T02:00:00.000Z'

function revision(): MacroCalendarRevision {
  return {
    revisionId: 'r-1', eventKey, releaseGroupKey: 'g', eventFamily: 'consumer-price-index',
    eventNameKey: 'cpi', countryCode: 'US', importanceGrade: 'high', periodKey: '2026-M10',
    lifecycleState: 'released', revisionKind: 'official-release', scheduledDate: '2026-11-13',
    scheduledAt: '2026-11-13T13:30:00.000Z', detectedAt: now, recordedAt: now,
    providerId: 'macro-calendar-bls', descriptorId: 'd', sourceUrl: 'u', evidenceHash: 'e',
    evidenceRefs: [], snapshotHash: 's', parserVersion: 'v', caveats: [],
    actual: { displayValue: '3.2%' }, previous: { displayValue: '3.0%' }
  } as MacroCalendarRevision
}

function harness() {
  const calendar = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(calendar as never, (sql) => calendar.exec(sql))
  const hall = new DatabaseSync(':memory:')
  createWorkLogStoreCore(hall)
  const submit = vi.fn(async (_request: unknown) => ({ kind: 'accepted' as const }))
  const text = '美国 10 月 CPI 同比 3.2%，高于预期 3.1%，也高于前值 3.0%。后续关注核心分项是否继续回落。'
  const invoke = (async () => ({ ok: true as const, output: { text }, providerId: 'p', modelId: 'm',
    trace: { taskId: 't', durationMs: 1 } })) as unknown as StructuredModelInvocationService['invoke']
  // 解读正文自 2026-12-15 起由 DSH 丑牛写（用户：改走 DSH 丑牛）。这条用例给一个「秒回正文」的
  // 假端口；产品侧模型服务那个假 invoke 仍然传（装配签名留着它），但这条链一次都不会碰它。
  const resolveDshRuntime = async () => ({
    port: {
      invoke: async () => ({
        outcome: { state: 'completed' as const, runId: 'run-1', text },
        runId: 'run-1', mode: 'terminal' as const, fieldNames: ['output'], replayed: false
      }),
      startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })
    },
    botId: 'session-ox'
  })
  const service = wireMacroCalendarEventInterpretation({
    repository: { getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: () => [] } as never,
    // 每次调用往后走一秒：真实时钟下两次生成的 occurredAt 不同（殿行按 (work_key, occurred_at) 幂等）。
    database: calendar, invoke, resolveDshRuntime, now: (() => {
      let tick = 0
      return () => new Date(Date.parse(now) + (tick += 1) * 1_000).toISOString()
    })(),
    workLogWrites: eventWatchWorkLogWritePoints,
    createWorkLogWrites: () => eventWatchWorkLogWritePoints,
    submitNotification: submit
  })
  return { calendar, hall, service, submit }
}

describe('重生成：同一条 onReady 链（殿行 / 推送 / delivered / 旧稿）', () => {
  it('连点两次：殿里两行、推送两次（键带版本）、delivered 两版、旧稿仍可查', async () => {
    const h = harness()
    const first = await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(first.state).toBe('ready')
    const second = await h.service.request({ eventKey, locale: 'zh-CN' })
    expect(second.state).toBe('ready')
    expect((second as { generation?: number }).generation).toBe(2)

    // ① 殿里多一行：同一 interpretation:<事件键> 两条 revision。
    const rows = h.hall.prepare(`select revision, occurred_at from agent_hall_work_log
      where work_key = ? order by revision`).all(`interpretation:${eventKey}`) as
      Array<{ revision: number; occurred_at: string }>
    expect(rows.map((row) => row.revision)).toEqual([1, 2])

    // ② 手机提交两次，去重键带版本（两条都能推）。
    expect(h.submit).toHaveBeenCalledTimes(2)
    const vars = h.submit.mock.calls.map((call) => (call[0] as { dedupeVars: { vars: Record<string, string> } })
      .dedupeVars.vars)
    expect(vars[0]?.generation).toBe('1')
    expect(vars[1]?.generation).toBe('2')
    expect(vars[0]?.eventKey).toBe(vars[1]?.eventKey)
    expect(vars[0]?.dataKey).toBe(vars[1]?.dataKey)

    // ③ delivered 两版都写上了（逐字来自同一份渲染）。
    const dataKey = vars[0]!.dataKey!
    const gen1 = readCalendarInterpretation(h.calendar, { eventKey, dataKey, locale: 'zh-CN' })
    expect(gen1?.generation).toBe(2)
    expect(gen1?.delivered?.body).toContain('美国 10 月 CPI')
    const deliveredCount = (h.calendar.prepare(`select count(*) as n
      from mi_macro_calendar_event_interpretation where delivered_json is not null`).get() as { n: number }).n
    expect(deliveredCount, '两版各写一份 delivered').toBe(2)

    // ④ 旧稿仍可查。
    const oldDraft = h.calendar.prepare(`select text from mi_macro_calendar_event_interpretation
      where event_key = ? and generation = 1`).get(eventKey) as { text: string } | undefined
    expect(oldDraft?.text).toBeTruthy()
    h.calendar.close(); h.hall.close()
  })
})
