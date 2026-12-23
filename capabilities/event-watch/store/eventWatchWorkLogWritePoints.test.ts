import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { configureWorkRecordRuntime } from '@platform/agent-hall'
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

  it('播报实时写一次；同链已有行即跳过；失败行状态随事件落库', () => {
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z', titleParams: { object: 'CPI' }
    })).toBe(true)
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z'
    })).toBe(false)
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-2', occurredAt: '2026-12-20T12:05:00.000Z', failureCode: 'channel-unreachable'
    })).toBe(true)
    expect(appended).toHaveLength(2)
    expect(appended[0]).toMatchObject({
      workKey: 'broadcast:batch-1', actorKey: 'zodiac-ox', event: 'finish',
      titleKey: eventWatchActorDeclaration.titleKeys.find(key => key.endsWith('.calendarBroadcast')),
      moduleId: CALENDAR_PRODUCT_ID, revision: 1
    })
    expect(appended[1]).toMatchObject({
      workKey: 'broadcast:batch-2', event: 'fail',
      detailRef: { broadcast: 'batch-2', failureCode: 'channel-unreachable' }, revision: 1
    })
  })

  it('启动对账补记条目：已有行不补、缺的补并返回补了几条', () => {
    expect(eventWatchWorkLogWritePoints.broadcastSaved({
      batchId: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z', titleParams: { object: 'CPI' }
    })).toBe(true)
    const written = eventWatchWorkLogWritePoints.backfillBusinessRows('broadcast', [
      { key: 'batch-1', occurredAt: '2026-12-20T12:00:00.000Z' },
      {
        key: 'batch-2', occurredAt: '2026-12-20T12:05:00.000Z', failureCode: 'channel-unreachable',
        content: { titleParams: { object: '非农' }, payload: { summary: '预期 18 万 · 待公布' } }
      }
    ])
    expect(written).toBe(1)
    expect(appended).toHaveLength(2)
    expect(appended[1]).toMatchObject({
      workKey: 'broadcast:batch-2', event: 'fail', titleParams: { object: '非农' },
      payload: { summary: '预期 18 万 · 待公布' }, revision: 1
    })
    // 再跑一次对账不再追加。
    expect(eventWatchWorkLogWritePoints.backfillBusinessRows('broadcast', [
      { key: 'batch-2', occurredAt: '2026-12-20T12:05:00.000Z' }
    ])).toBe(0)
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
