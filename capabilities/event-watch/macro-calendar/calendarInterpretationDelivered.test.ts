import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { notificationEventReasonKey, notificationEventTitleKey }
  from '@platform/notifications/contracts/platformNotificationEvents'

import { registerCalendarNotificationCopyPort, resetCalendarPortsForTest } from '../application/calendarPorts'
import {
  CALENDAR_INTERPRETATION_EVENT_ID, renderCalendarInterpretationNotification
} from './calendarInterpretationPush'
import {
  readCalendarInterpretation, recordCalendarInterpretationDelivered
} from './interpretation/calendarEventInterpretationStore'

const copy: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<string, string>>>> = {
  'zh-CN': {
    [notificationEventTitleKey(CALENDAR_INTERPRETATION_EVENT_ID)]: '🐂 丑牛 · 发布解读 · {object}',
    [notificationEventReasonKey(CALENDAR_INTERPRETATION_EVENT_ID)]: '你打开了日历事件的发布解读。'
  },
  'en-US': {
    [notificationEventTitleKey(CALENDAR_INTERPRETATION_EVENT_ID)]: '🐂 Ox · Release interpretation · {object}',
    [notificationEventReasonKey(CALENDAR_INTERPRETATION_EVENT_ID)]: 'You turned on the release interpretation for calendar events.'
  }
}

beforeEach(() => {
  registerCalendarNotificationCopyPort({ sentence: (language, key) => copy[language][key] ?? '' })
})
afterEach(() => resetCalendarPortsForTest())

/**
 * **抽屉第一块「已推送给客户的内容」**（用户 2026-12-12）：文字必须与推送载荷**逐字一致**，
 * 由同一个函数产出（`renderCalendarInterpretationNotification`），落库后再读回来，不是抽屉自己拼。
 *
 * 三条判据：① 落库再读回 == 推送载荷；② 推失败/没推过 → 没有这一块（不是占位）；
 * ③ 双语各存各的，英文没有那一行就不出英文那一块。
 */
const openDatabase = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table if not exists mi_macro_calendar_event_interpretation (
    event_key text not null, data_key text not null, locale text not null,
    generation integer not null default 1, state text not null,
    text text, model_ref text, generated_at text not null, snapshot_hash text not null,
    evidence_scope_json text not null, failure_code text, delivered_json text,
    primary key (event_key, data_key, locale, generation))`)
  return database
}

const readyRow = (database: DatabaseSync, input: Readonly<{ eventKey: string; dataKey: string
  locale: 'zh-CN' | 'en-US'; text: string }>): void => {
  database.prepare(`insert into mi_macro_calendar_event_interpretation
    (event_key, data_key, locale, state, text, generated_at, snapshot_hash, evidence_scope_json)
    values (?,?,?,'ready',?,'2026-12-12T08:00:00.000Z','hash','[]')`)
    .run(input.eventKey, input.dataKey, input.locale, input.text)
}

describe('推送给客户的那一份原文：同函数、逐字、可回查', () => {
  it('① 落库再读回 == 推送载荷（同一函数产出，逐字相等）', () => {
    const database = openDatabase()
    const text = '核心服务价格黏性未松动，降息路径继续后移，但快速降息的门槛已经降低。'
    readyRow(database, { eventKey: 'evt-1', dataKey: 'hash-1', locale: 'zh-CN', text })
    const content = renderCalendarInterpretationNotification({
      eventName: '核心服务价格', periodKey: '2026-11', 'zh-CN': text })!
    const rendered = content['zh-CN']!
    recordCalendarInterpretationDelivered(database, {
      eventKey: 'evt-1', dataKey: 'hash-1', locale: 'zh-CN', title: rendered.title, body: rendered.body })

    const row = readCalendarInterpretation(database, { eventKey: 'evt-1', dataKey: 'hash-1', locale: 'zh-CN' })
    expect(row?.delivered, '抽屉读到的必须是推送那一份').toEqual({ title: rendered.title, body: rendered.body })
    expect(row?.delivered?.body).toBe(rendered.body)
    database.close()
  })

  it('② 推失败 / 没推过 → 没有这一块（不是空串、不是占位）', () => {
    const database = openDatabase()
    readyRow(database, { eventKey: 'evt-2', dataKey: 'hash-2', locale: 'zh-CN', text: '正文' })
    const row = readCalendarInterpretation(database, { eventKey: 'evt-2', dataKey: 'hash-2', locale: 'zh-CN' })
    expect(row?.delivered).toBeUndefined()
    // 解读本身仍是 ready：推没推成不影响出稿。
    expect(row?.state).toBe('ready')
    database.close()
  })

  it('③ 双语各存各的：英文没有那一行就不出英文那一块，不拿中文顶', () => {
    const database = openDatabase()
    readyRow(database, { eventKey: 'evt-3', dataKey: 'hash-3', locale: 'zh-CN', text: '中文正文' })
    readyRow(database, { eventKey: 'evt-3', dataKey: 'hash-3', locale: 'en-US', text: 'English body' })
    const content = renderCalendarInterpretationNotification({
      eventName: 'CPI', periodKey: '2026-11', 'zh-CN': '中文正文', 'en-US': 'English body' })!
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const rendered = content[locale]!
      recordCalendarInterpretationDelivered(database, {
        eventKey: 'evt-3', dataKey: 'hash-3', locale, title: rendered.title, body: rendered.body })
    }
    const zh = readCalendarInterpretation(database, { eventKey: 'evt-3', dataKey: 'hash-3', locale: 'zh-CN' })
    const en = readCalendarInterpretation(database, { eventKey: 'evt-3', dataKey: 'hash-3', locale: 'en-US' })
    expect(zh?.delivered?.body).toContain('中文正文')
    expect(en?.delivered?.body).toContain('English body')
    expect(en?.delivered?.title).not.toBe(zh?.delivered?.title)
    // 只有中文那一版时：英文那一行根本不存在 → 没有 delivered。
    const database2 = openDatabase()
    readyRow(database2, { eventKey: 'evt-4', dataKey: 'hash-4', locale: 'zh-CN', text: '只有中文' })
    recordCalendarInterpretationDelivered(database2, { eventKey: 'evt-4', dataKey: 'hash-4', locale: 'zh-CN',
      title: 't', body: 'b' })
    expect(readCalendarInterpretation(database2, { eventKey: 'evt-4', dataKey: 'hash-4', locale: 'en-US' }))
      .toBeUndefined()
    database.close(); database2.close()
  })

  it('④ 投递后正文被改写：读回来仍是投递那一刻那一份（殿里不按当前正文/模板重拼）', () => {
    const database = openDatabase()
    const deliveredText = '这是投递那一刻的成品：核心通胀回落，方向与官方一致，全文到此结束。'
    readyRow(database, { eventKey: 'evt-5', dataKey: 'hash-5', locale: 'zh-CN', text: deliveredText })
    const content = renderCalendarInterpretationNotification({
      eventName: '核心 CPI', periodKey: '2026-11', 'zh-CN': deliveredText })!
    const rendered = content['zh-CN']!
    recordCalendarInterpretationDelivered(database, {
      eventKey: 'evt-5', dataKey: 'hash-5', locale: 'zh-CN', title: rendered.title, body: rendered.body })

    // 事后正文换了（重生成写了新版、或有人改了这一行）：解读本身变了，但推送原文是历史事实。
    database.prepare(`update mi_macro_calendar_event_interpretation set text = ? where event_key = 'evt-5'`)
      .run('换成了另一段完全不同的正文。')
    const row = readCalendarInterpretation(database, { eventKey: 'evt-5', dataKey: 'hash-5', locale: 'zh-CN' })
    expect(row?.text, '正文确实换了（这条用例才不是在自证）').toBe('换成了另一段完全不同的正文。')
    expect(row?.delivered?.body, '殿里那一块必须是投递时冻结的原文').toBe(rendered.body)
    expect(row?.delivered?.body).not.toBe('换成了另一段完全不同的正文。')
    // 改文案表（标题那句）也不许回写历史行：标题同样是投递时那一串。
    expect(row?.delivered?.title).toBe(rendered.title)
    database.close()
  })
})
