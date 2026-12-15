import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { resolveDedupeKey } from '@platform/notifications/runtime/notificationSubmitValidation'

import { marketIntelligenceProductManifest } from '../../../product.manifest'
import { failedReasonLineOf } from '../../../desktop/pages/intelligence/zodiacHall/zodiacHallCardLines'
import { DEFAULT_CALENDAR_REMINDER_SETTINGS } from '../../../contracts/calendarEventReminder'
import { CALENDAR_EVENT_UPCOMING_EVENT_ID, registerCalendarEventReminderJob }
  from './calendarEventReminderJob'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'
import { wireCalendarBroadcastWorkLog } from './calendarBroadcastWorkLogWiring'
import { calendarBroadcastWorkLogContentOfRecordedRow } from './calendarBroadcastWorkLogContent'
import { objectNamesMergedOf } from './calendarReleaseBroadcast'
import { createWorkLogStore } from '../store/workLogStore'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'

/**
 * **播出事故两处修复**（用户 2026-12-14 报「播报报错了」）。
 *
 * ① 去重键撞车：同刻三国（CA/DE/KR）的 60 分钟档共用 `calendar-broadcast:release:{时刻}:60`，
 *    平台判成同一条，后两条被合并 → 手机只收到 CA 那条，另外两条记成 `push-not-attempted`。
 *    判据：三国三条 → 三次提交、三个**不同的**去重键；同一国重复扫描 → 键不变（平台才合并得掉）。
 * ② 殿行「未记录原因」：库里明明有 `failure_code`，殿那行却没写原因。判据：三种码各一条，
 *    读者看到的是人话、且不含裸码。
 */
const NOW = '2026-12-14T15:05:00.000Z'
const ACCEPTED_AND_PUSHED = {
  kind: 'accepted', recordId: 'notification-1', levels: ['channel'] as const, suppressedLevels: [] as const,
  delivery: { push: { state: 'sent-accepted' as string, reason: undefined as string | undefined } }
}

/** 同刻、不同国家：2026-12-14 15:05 那一拍的真实现场。 */
function eventOf(countryCode: string, title: string, metricKey?: string): CalendarBroadcastEvent {
  return {
    eventKey: `observation-${metricKey ?? countryCode}`, title,
    countryName: countryCode, countryCode,
    ...(metricKey === undefined ? {} : { metricKey }),
    // 16:05 发布、此刻 15:05 → 落在 60 分钟档。
    scheduledAt: '2026-12-14T16:05:00.000Z', importance: 'high', tier: 2, instantKind: 'start'
  }
}

function harness(events: readonly CalendarBroadcastEvent[]) {
  const submit = vi.fn(async (_request: NotificationSubmitRequest) => ACCEPTED_AND_PUSHED)
  const recordBroadcast = vi.fn()
  const job = registerCalendarEventReminderJob(
    { registerHandler: () => undefined, setSchedule: () => undefined, removeSchedule: () => undefined },
    {
      readSettings: () => ({ state: 'readable' as const, settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true } }),
      readEvents: () => ({ state: 'available' as const, events }),
      submit: submit as never, now: () => NOW, timeZone: () => 'Asia/Shanghai',
      recordBroadcast, log: () => undefined
    } as never
  )
  return { job, submit, recordBroadcast }
}

/** 用**声明里真实的模板**展开键：不在用例里抄一遍模板，否则模板改了用例还是绿。 */
function dedupeKeyOf(request: NotificationSubmitRequest): string | undefined {
  const declaration = marketIntelligenceProductManifest.notificationEvents
    .find((entry) => entry.id === CALENDAR_EVENT_UPCOMING_EVENT_ID)
  return resolveDedupeKey(declaration as never, request.dedupeVars as never)
}

describe('同刻多国：各推各的，不再被平台合并成一条', () => {
  it('CA / DE / KR 三条 → 三次提交、三个不同的去重键、三条都算发到', async () => {
    const h = harness([
      eventOf('CA', '批发物价指数 · 加拿大'),
      eventOf('DE', '批发物价指数 · 德国'),
      eventOf('KR', 'L货币供应(年率) · 韩国')
    ])
    const result = await h.job.runOnce()
    expect(h.submit).toHaveBeenCalledTimes(3)
    expect(result.submitted).toHaveLength(3)
    const keys = h.submit.mock.calls.map((call) => dedupeKeyOf(call[0]))
    expect(new Set(keys).size, '三个国家必须三个键').toBe(3)
    for (const key of keys) expect(key).toMatch(/^calendar-broadcast:release:(CA|DE|KR):/u)
    // 三条都按「手机已受理」写记录（以前 DE/KR 是 push-not-attempted）。
    for (const call of h.recordBroadcast.mock.calls) {
      expect(call[0]).toMatchObject({ submit: { state: 'delivered' } })
    }
  })

  it('同一国同档重复扫描：键一模一样 → 平台才会合并成一条（不许每次换键）', async () => {
    const h = harness([eventOf('CA', '批发物价指数 · 加拿大')])
    await h.job.runOnce()
    await h.job.runOnce()
    const keys = h.submit.mock.calls.map((call) => dedupeKeyOf(call[0]))
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
  })
})

/**
 * **同场同名两测度**（用户 2026-12-14 截图「批发物价指数 + 批发物价指数」）：
 * PPI 的年率与月率显示名相同，直接并起来就是同一个名字写两遍。
 * 判据：合并成一条、测度不同就标出来；顺序按发布顺序，不按字典序。
 */
describe('对象格：同名合并、测度标注', () => {
  it('同名双测度 → 一条并标（年率/月率）；同名同测度 → 一条；不同名 → 各自一条', () => {
    expect(objectNamesMergedOf([
      { objectName: '批发物价指数', title: '批发物价指数 · 德国', measure: '年率' },
      { objectName: '批发物价指数', title: '批发物价指数 · 德国', measure: '月率' }
    ])).toEqual(['批发物价指数（年率/月率）'])
    // 两个测度相同（或都没测度）：只留一条，不加括号。
    expect(objectNamesMergedOf([
      { objectName: 'CPI 年率', title: 'a', measure: '年率' },
      { objectName: 'CPI 年率', title: 'b', measure: '年率' }
    ])).toEqual(['CPI 年率'])
    expect(objectNamesMergedOf([
      { objectName: 'CPI 年率', title: 'a' }, { objectName: '核心 CPI 年率', title: 'b' }
    ])).toEqual(['CPI 年率', '核心 CPI 年率'])
  })

  it('一场发布真的产出合并后的对象名（走播报那一跳，不只测辅助函数）', async () => {
    const h = harness([
      // 同一国家、同一时刻、同一个显示名，两个测度（真库里 PPI 年率/月率就是这样）。
      eventOf('DE', '批发物价指数', 'DE.PPI.NSA.YOY'),
      eventOf('DE', '批发物价指数', 'DE.PPI.SA.MOM')
    ] as never)
    await h.job.runOnce()
    const recorded = h.recordBroadcast.mock.calls[0]?.[0] as { objectNames: readonly string[] }
    expect(recorded.objectNames).toEqual(['批发物价指数（年率/月率）'])
    // 对象格拼出来之后也不许出现两个一样的名字。
    const object = String((recorded as never as { objectNames: string[] }).objectNames.join(' + '))
    expect(object).not.toBe('批发物价指数 + 批发物价指数')
  })

  it('老行（object_names_json 里存着重复名）读口也不拼两遍', () => {
    const content = calendarBroadcastWorkLogContentOfRecordedRow({
      items: ['批发物价指数 · 德国'], scheduledAt: '2026-12-14T16:05:00.000Z',
      objectNames: ['批发物价指数', '批发物价指数'], slot: '1h', itemKeys: ['uuid-de']
    })
    expect(content.titleParams.object).toBe('批发物价指数')
  })
})

describe('没发出去时殿行说的是人话，不是「未记录原因」', () => {
  const rowOf = (failureCode: string) => calendarBroadcastWorkLogContentOfRecordedRow({
    items: ['L货币供应(年率) · 韩国'], scheduledAt: '2026-12-14T16:05:00.000Z',
    objectNames: ['L货币供应(年率)'], slot: '1h', summary: '1 条 · 还有 60 分钟', itemKeys: ['uuid-kr'],
    failureCode
  })

  it('push-not-attempted / channel-rejected / push-backoff 各一条：人话、不含裸码', () => {
    for (const code of ['push-not-attempted', 'channel-rejected', 'push-backoff']) {
      const content = rowOf(code)
      const detail = String(content.payload.detail ?? '')
      expect(detail, `${code} 要有人话`).not.toBe('')
      expect(detail, `${code} 不许把裸码印上屏`).not.toContain(code)
      // **读者真正看到的那一行**：走殿上同一个函数，不能落到「未记录原因」。
      const line = failedReasonLineOf({
        status: 'failed', payload: { ...content.payload }, summary: content.payload.summary,
        unrecordedText: '未记录原因'
      })
      expect(line, `${code} 在殿上显示成「未记录原因」`).not.toBe('未记录原因')
      expect(line).not.toContain(code)
    }
  })

  it('未登记的码：也给一句能懂的话（不印码、不说「未记录原因」）', () => {
    const content = rowOf('some-brand-new-code')
    expect(String(content.payload.detail ?? '')).not.toBe('')
    expect(String(content.payload.detail ?? '')).not.toContain('some-brand-new-code')
    expect(failedReasonLineOf({ status: 'failed', payload: { ...content.payload },
      summary: '', unrecordedText: '未记录原因' })).not.toBe('未记录原因')
  })

  it('发出去的行没有这一句（失败原因只属于没发出去的那一次）', () => {
    const content = rowOf('')
    expect(content.payload).not.toHaveProperty('detail')
    // 摘要仍是这条播报自己的内容话（有事件身份时按预期推导，与失败原因无关）。
    expect(content.payload.summary).toBe('机构预期未取到')
  })
})

/**
 * **写点那一跳的真断点**（2026-12-14 查出来的）：内容模块要的 `slot` / `summary` / `failureCode`
 * 原来只在读口 `list()` 里有，实时写入时 `onRecorded` 没带——于是「日型不写发布日」「失败说人话」
 * 两处口径在运行时从来没生效过（用例直接调内容模块，看不见这个断点）。这条走真写点。
 */
describe('实时写点 → 殿行内容：slot / summary / failureCode 必须一路带到', () => {
  const writeThenRead = (submit: 'delivered' | { state: 'failed'; failureCode: string }) => {
    const database = new DatabaseSync(':memory:')
    const hall = new DatabaseSync(':memory:')
    createWorkLogStore(hall)
    const captured: Array<Record<string, unknown>> = []
    const writes = createWorkLogWritePoints({ database: hall, workLog: createWorkLogStore(hall) })
    // **用接线返回的那个 log**：它才是带 onRecorded 的那一份（自己另建一个就绕过了写点）。
    const { log } = wireCalendarBroadcastWorkLog({
      database,
      workLogWrites: {
        broadcastSaved: (entry) => {
          captured.push({ ...entry })
          return writes.broadcastSaved(entry)
        },
        backfillBusinessRows: (...args) => writes.backfillBusinessRows(...args)
      }
    })
    log.record({
      id: 'auto:calendar-broadcast-day:2026-12-15:delivered', trigger: 'auto', slot: 'daytype',
      scheduledAt: '2026-12-15T00:00:00.000Z',
      items: ['期权到期'], objectNames: ['期权到期'],
      summary: '明天（12-15）：期权到期',
      submit: submit === 'delivered' ? { state: 'delivered' } : submit,
      submittedAt: NOW
    })
    database.close(); hall.close()
    return captured[0] as { titleParams: Record<string, string>; payload: Record<string, string> }
  }

  it('日型：摘要用自己那句、不写发布日（两个字段都真的带到了写点）', () => {
    const entry = writeThenRead('delivered')
    expect(entry.payload.summary).toBe('明天（12-15）：期权到期')
    expect(entry.titleParams).not.toHaveProperty('releasedOn')
  })

  it('失败：原因码一路带到内容模块，翻成人话进 payload.detail', () => {
    const entry = writeThenRead({ state: 'failed', failureCode: 'push-not-attempted' })
    expect(String(entry.payload.detail ?? '')).toContain('手机没收到')
    expect(String(entry.payload.detail ?? '')).not.toContain('push-not-attempted')
  })
})
