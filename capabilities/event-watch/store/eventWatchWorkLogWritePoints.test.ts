import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { configureWorkRecordRuntime } from '@platform/agent-hall'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'
import type { WorkRecordStorePort } from '@platform/agent-hall'

import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'
import { eventWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import {
  buildEventWatchBroadcastWorkRecord,
  buildEventWatchInterpretationWorkRecord,
  buildEventWatchWebBackfillWorkRecord,
  eventWatchWorkLogWritePoints
} from './eventWatchWorkLogWritePoints'

type StoredRow = Readonly<Record<string, unknown>> & Readonly<{
  workKey: string
  revision: number
  occurredAt: string
}>

let rows: StoredRow[] = []
let appended: StoredRow[] = []

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key, params) =>
    key.endsWith('.calendarBroadcast') ? `日历播报 · ${String(params?.object ?? '')}` : key,
  product: (_language, key, params) =>
    key.endsWith('.hall.stream.line') ? `${String(params?.title ?? '')} · ${String(params?.result ?? '')}`
      : key.endsWith('.status.succeeded') ? '已完成' : key.endsWith('.status.failed') ? '失败' : key
})

/** 平台 `WorkRecordStorePort` 的内存替身：版本由底层 append 落，幂等按 (workKey, occurredAt)。 */
function installStore(): void {
  const store: WorkRecordStorePort = {
    latestOf: (workKey) => {
      const row = rows.filter(item => item.workKey === workKey).at(-1)
      return row === undefined ? undefined : { revision: row.revision, payload: row.payload as never }
    },
    append: (input) => {
      const row = input as unknown as StoredRow
      rows.push(row)
      appended.push(row)
      return rows.length
    },
    hasRowAt: (workKey, occurredAt) => rows.some(row => row.workKey === workKey && row.occurredAt === occurredAt),
    hasTerminalRow: () => false,
    transaction: run => run()
  }
  configureWorkRecordRuntime(store)
}

beforeEach(() => {
  rows = []
  appended = []
  resetHallStreamForTests()
  installStore()
})

afterEach(() => resetWorkRecordRuntimeForTests())

describe('W5 播报 / 条目补记', () => {
  it('构建 W5 播报入参：actor zodiac-ox、ox.calendarBroadcast、失败走 fail', () => {
    const ok = buildEventWatchBroadcastWorkRecord({
      batchId: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z',
      titleParams: { object: '核心 CPI 年率' }, payload: { summary: '预期 3.7% · 待公布' }
    })
    expect(ok).toMatchObject({
      workKey: 'broadcast:batch-1',
      actorId: 'zodiac-ox',
      event: 'finish',
      occurredAt: '2026-12-20T12:00:00.000Z',
      titleKey: eventWatchActorDeclaration.titleKeys.find(key => key.endsWith('.calendarBroadcast')),
      titleParams: { object: '核心 CPI 年率' },
      payload: { summary: '预期 3.7% · 待公布' },
      detailRef: { broadcast: 'batch-1' },
      moduleId: CALENDAR_PRODUCT_ID
    })
    const failed = buildEventWatchBroadcastWorkRecord({
      batchId: 'batch-2', occurredAt: '2026-12-20T12:05:00.000Z', failureCode: 'channel-unreachable'
    })
    expect(failed).toMatchObject({
      workKey: 'broadcast:batch-2', event: 'fail', detailRef: { broadcast: 'batch-2', failureCode: 'channel-unreachable' }
    })
  })

  it('播报只写 ZSH 流水：不进工作记录/任务列表，失败词单独标红', () => {
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z', titleParams: { object: 'CPI' }
    })).toBe(true)
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-2', occurredAt: '2026-12-20T12:05:00.000Z', failureCode: 'channel-unreachable'
    })).toBe(true)
    expect(appended, '播报不进殿里的任务列表').toHaveLength(0)
    const lines = readHallLines()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ actorKey: 'zodiac-ox' })
    expect(lines[0]!.text).toContain('日历播报 · CPI')
    expect(lines[0]!.text).toContain('已完成')
    expect(lines[1]!.text).toContain('失败')
  })

  it('启动对账不再把历史播报补进工作记录或 ZSH 流水', () => {
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z', titleParams: { object: 'CPI' }
    })).toBe(true)
    expect(readHallLines()).toHaveLength(1)
    const written = eventWatchWorkLogWritePoints.backfillBusinessRows('broadcast', [
      { key: 'batch-2', occurredAt: '2026-12-20T12:05:00.000Z', content: { titleParams: { object: '非农' } } }
    ])
    expect(written).toBe(0)
    expect(appended).toHaveLength(0)
    expect(readHallLines()).toHaveLength(1)
  })
})

describe('W7 上网取证', () => {
  it('构建入参：对象名来自指标码，失败带原因码且事件为 fail', () => {
    const record = buildEventWatchWebBackfillWorkRecord({
      action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11', occurredAt: '2026-12-09T12:30:00.000Z',
      state: 'done', value: '3.1', domain: 'example.com', measure: 'consensus', push: { state: 'submitted', reason: 'ok' }
    })
    expect(record).toMatchObject({
      workKey: 'web-backfill:consensus:US|US.CPI.NSA.YOY|2026-11',
      actorId: 'zodiac-ox', event: 'finish',
      titleKey: eventWatchActorDeclaration.titleKeys.find(key => key.endsWith('.webBackfill')),
      titleParams: { object: 'CPI 年率' },
      payload: { summary: expect.stringContaining('网上共识') },
      detailRef: {
        action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11', value: '3.1',
        domain: 'example.com', measure: 'consensus', push: { state: 'submitted' }
      },
      moduleId: CALENDAR_PRODUCT_ID
    })
    const failed = buildEventWatchWebBackfillWorkRecord({
      action: 'release-time', objectKey: 'US|US.FOMC.2026-12-09|x|y',
      occurredAt: '2026-12-09T12:00:00.000Z', state: 'failed', reasonCode: 'not-found'
    })
    expect(failed).toMatchObject({
      event: 'fail', detailRef: { action: 'release-time', reasonCode: 'not-found' },
      payload: { summary: '公布时刻 · x 期' }
    })
    const skipped = buildEventWatchWebBackfillWorkRecord({
      action: 'release-time', objectKey: 'US|US.FOMC.2026-12-09|x|y',
      occurredAt: '2026-12-09T12:00:00.000Z', state: 'skipped', reasonCode: 'not-found'
    })
    expect(skipped).toMatchObject({
      event: 'stop', terminal: 'skipped', detailRef: { action: 'release-time', reasonCode: 'not-found' }
    })
  })

  it('按 (workKey, occurredAt) 去重，同一尝试重试不追加、换时刻是新行', () => {
    const base = {
      action: 'consensus' as const, objectKey: 'US|US.CPI.NSA.YOY|2026-11', occurredAt: '2026-12-09T12:30:00.000Z',
      state: 'done' as const
    }
    expect(eventWatchWorkLogWritePoints.webBackfillRecorded(base)).toBe(true)
    expect(eventWatchWorkLogWritePoints.webBackfillRecorded(base)).toBe(false)
    expect(eventWatchWorkLogWritePoints.webBackfillRecorded({ ...base, occurredAt: '2026-12-09T12:40:00.000Z' })).toBe(true)
    expect(appended).toHaveLength(2)
    expect(appended[1]).toMatchObject({ revision: 2, actorKey: 'zodiac-ox' })
  })
})

describe('W8 发布解读出稿', () => {
  it('有对象用 .interpretation 并写对象；无对象用 .interpretationNoObject', () => {
    const withObject = buildEventWatchInterpretationWorkRecord({
      eventKey: 'event-1', dataKey: 'data-1', occurredAt: '2026-12-20T12:00:00.000Z', object: '核心 CPI 年率 · 2026-11 期'
    })
    expect(withObject).toMatchObject({
      workKey: 'interpretation:event-1', actorId: 'zodiac-ox', event: 'finish',
      titleKey: eventWatchActorDeclaration.titleKeys.find(key => key.endsWith('.interpretation')),
      titleParams: { object: '核心 CPI 年率 · 2026-11 期' },
      detailRef: {
        table: 'mi_macro_calendar_event_interpretation', interpretationEventKey: 'event-1', dataKey: 'data-1'
      },
      moduleId: CALENDAR_PRODUCT_ID
    })
    const withoutObject = buildEventWatchInterpretationWorkRecord({
      eventKey: 'event-2', dataKey: 'data-2', occurredAt: '2026-12-20T12:00:00.000Z', object: '  '
    })
    expect(withoutObject).toMatchObject({
      workKey: 'interpretation:event-2',
      titleKey: eventWatchActorDeclaration.titleKeys.find(key => key.endsWith('.interpretationNoObject'))
    })
    expect(withoutObject).not.toHaveProperty('titleParams')
  })

  it('出稿按 (workKey, occurredAt) 幂等，重复出稿不追加', () => {
    const input = { eventKey: 'event-1', dataKey: 'data-1', occurredAt: '2026-12-20T12:00:00.000Z', object: 'CPI' }
    expect(eventWatchWorkLogWritePoints.interpretationRecorded(input)).toBe(true)
    expect(eventWatchWorkLogWritePoints.interpretationRecorded(input)).toBe(false)
    expect(appended).toHaveLength(1)
    expect(appended[0]).toMatchObject({ actorKey: 'zodiac-ox', event: 'finish', revision: 1 })
  })
})
