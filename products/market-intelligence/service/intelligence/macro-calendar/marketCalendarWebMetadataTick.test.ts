import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { createMacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { runWebMetadataTick } from './marketCalendarWebMetadataTick'

/**
 * **B 的作业本体**（Chief 2026-12-10：先接 B 的作业）。
 *
 * 四条判据都要能红：
 * ① 日期型事件 + 检索返回 19:00Z → 覆盖层有一行 `source=web-backfill`，写后读出来是 19:00（读侧另有用例）；
 * ② 检索说 not-found → **不写**覆盖层、队列记 not-found、一小时后重试（不在同一分钟连着打）；
 * ③ 读者手填过 → 网上补录不覆盖（把写入口那道闸去掉即红，见 B 那笔的用例，这里只钉「作业不写」）；
 * ④ 一次只派一条：两行待跑，这一拍只调一次检索。
 */
const eventDate = '2026-12-10'

function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  for (const [metricKey, sourceEventId] of [['US.FOMC.2026-12-09', 'fomc-a'], ['US.FOMC.2026-12-11', 'fomc-b']] as const) {
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey, periodKey: sourceEventId, scheduledDate: eventDate,
      firstScheduledDate: eventDate, timePrecision: 'date', status: 'scheduled',
      valuesJson: '{}', valueState: 'missing', identityKind: 'code',
      sourceProviderId: 'macro-calendar-narwhal-central-bank-activities', sourceEventId,
      parserVersion: 'v1', observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z',
      eventType: 'central-bank-activity'
    })
  }
  return database
}

const memoryStore = (seed: readonly Record<string, unknown>[] = []) => {
  let rows = seed.map((row) => ({ ...row })) as unknown as Parameters<
    Parameters<typeof createMacroCalendarReleaseTimeOverrideStore>[0]['writeAll']>[0]
  const store = createMacroCalendarReleaseTimeOverrideStore({
    readAll: async () => [...rows],
    writeAll: async (next) => { rows = [...next] }
  })
  return { store, rows: () => rows as readonly Record<string, unknown>[] }
}

const found = (scheduledAt = '2026-12-10T19:00:00.000Z') => vi.fn(async () => ({
  kind: 'found' as const, scheduledAt, scheduledDate: '2026-12-10',
  sourceUrl: 'https://www.federalreserve.gov/monetarypolicy.htm',
  fetchedAt: '2026-12-09T12:00:00.000Z', snippet: 'Statement at 2:00 p.m. EST'
}))

describe('B 作业：扫描 → 派一条 → 写覆盖层 / 不写', () => {
  it('① 日期型事件 + 检索返回 19:00Z：覆盖层写入一行，来源是网上补录、带域名', async () => {
    const database = openDatabase()
    const { store, rows } = memoryStore()
    const askAnalyst = found()
    const outcome = await runWebMetadataTick(database, { store, askAnalyst,
      now: () => new Date('2026-12-09T12:00:00.000Z') })

    expect(outcome.dispatched).toMatchObject({ result: 'found' })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({ scheduledAt: '2026-12-10T19:00:00.000Z', scheduledDate: '2026-12-10',
      source: 'web-backfill', domain: 'www.federalreserve.gov' })
    const queue = database.prepare(`select status, last_result from mi_calendar_web_metadata`).all()
    expect(queue[0]).toMatchObject({ status: 'found', last_result: 'found' })
    database.close()
  })

  it('② 检索说 not-found：不写覆盖层，队列记 not-found 并排到一小时后', async () => {
    const database = openDatabase()
    const { store, rows } = memoryStore()
    const outcome = await runWebMetadataTick(database,
      { store, now: () => new Date('2026-12-09T12:00:00.000Z'), askAnalyst: vi.fn(async () => ({ kind: 'not-found' as const })) })

    expect(outcome.dispatched).toMatchObject({ result: 'not-found' })
    expect(rows()).toHaveLength(0)
    const row = database.prepare(`select status, last_result, next_attempt_at from mi_calendar_web_metadata`).get() as
      { status: string; last_result: string; next_attempt_at: string }
    expect(row).toMatchObject({ status: 'pending', last_result: 'not-found' })
    expect(row.next_attempt_at).toBe('2026-12-09T13:00:00.000Z')
    database.close()
  })

  it('③ 读者手填过：不去查、也不写（不覆盖手填）', async () => {
    const database = openDatabase()
    const { store, rows } = memoryStore([{ eventKey: 'US|US.FOMC.2026-12-09|fomc-a|2026-12-10',
      scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10',
      updatedAt: '2026-12-09T10:00:00.000Z' }])
    const askAnalyst = found()
    const outcome = await runWebMetadataTick(database, { store, askAnalyst,
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    expect(askAnalyst).not.toHaveBeenCalled()
    expect(outcome.dispatched).toMatchObject({ result: 'user-edited-present' })
    expect(await store.get('US|US.FOMC.2026-12-09|fomc-a|2026-12-10')).toMatchObject({
      scheduledAt: '2026-12-10T03:00:00.000Z', source: 'user-edited' })
    database.close()
  })

  it('④ 一次只派一条：两条待跑，这一拍只调一次检索', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const askAnalyst = found()
    await runWebMetadataTick(database, { store, askAnalyst, now: () => new Date('2026-12-09T12:00:00.000Z') })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    const pending = database.prepare(`select count(*) n from mi_calendar_web_metadata where status = 'pending'`).get() as { n: number }
    expect(pending.n).toBe(1)
    database.close()
  })
})
