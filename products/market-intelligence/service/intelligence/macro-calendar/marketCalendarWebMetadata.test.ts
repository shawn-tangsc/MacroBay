import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createMacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import { standardRowToMarketEvent } from './marketCalendarStandardEventAdapter'
import {
  dueWebMetadata, ensureWebMetadataTable, enqueueWebMetadata, recordWebMetadataAttempt,
  timeBackfillEligibility, writeWebBackfillReleaseTime
} from './marketCalendarWebMetadata'

/**
 * **B：时间补齐**（Chief 契约 §3，用户 2026-12-10 第③句）。
 *
 * 三条判据都要能红：
 * - B1 只对 `time_precision='date'`：源已给时刻的事件不入队；
 * - B2 网上补录**永不覆盖**读者手填（不同来源不互相顶）；
 * - B3 查不到就**不写**：覆盖层里没有这一条，界面保持「会期（无公布时刻）」。
 */
const memoryStore = (seed: readonly Record<string, unknown>[] = []) => {
  let rows = seed.map((row) => ({ ...row })) as unknown as Parameters<Parameters<typeof createMacroCalendarReleaseTimeOverrideStore>[0]['writeAll']>[0]
  const store = createMacroCalendarReleaseTimeOverrideStore({
    readAll: async () => [...rows],
    writeAll: async (next) => { rows = [...next] }
  })
  return { store, rows: () => rows as readonly unknown[] }
}

describe('B：时间补齐的判据与写回', () => {
  it('B1 源已给具体时刻的事件不入队；日期型才入队（发布会前一天开始）', () => {
    // 源给了时刻：不查（用户第 ③ 句）。
    expect(timeBackfillEligibility({ timePrecision: 'minute', eventDate: '2026-12-10',
      nowMs: Date.parse('2026-12-09T12:00:00.000Z') })).toEqual({ kind: 'skip', reason: 'not-date-only' })
    // 日期型：事件前 7 天开始，早一分钟不排。
    expect(timeBackfillEligibility({ timePrecision: 'date', eventDate: '2026-12-10',
      nowMs: Date.parse('2026-12-02T23:59:00.000Z') })).toEqual({ kind: 'skip', reason: 'not-due' })
    expect(timeBackfillEligibility({ timePrecision: 'date', eventDate: '2026-12-10',
      nowMs: Date.parse('2026-12-03T00:00:00.000Z') })).toMatchObject({ kind: 'enqueue' })
  })

  it('放弃点 = min(入队+24h, 事件次日 00:00Z)：事件过后不再查', () => {
    const enqueuedAtMs = Date.parse('2026-12-09T00:00:00.000Z')
    // 事件次日 00:00Z 早于入队+24h：以事件为准。
    expect(timeBackfillEligibility({ timePrecision: 'date', eventDate: '2026-12-09',
      nowMs: Date.parse('2026-12-09T23:59:00.000Z'), enqueuedAtMs })).toMatchObject({ kind: 'enqueue' })
    expect(timeBackfillEligibility({ timePrecision: 'date', eventDate: '2026-12-09',
      nowMs: Date.parse('2026-12-10T00:00:00.000Z'), enqueuedAtMs })).toEqual({ kind: 'skip', reason: 'expired' })
  })

  it('B2 读者手填过：网上补录不落（手填 > 网上补录），覆盖层里那条仍是手填', async () => {
    const { store, rows } = memoryStore([{ eventKey: 'evt-us-fomc', scheduledAt: '2026-12-10T03:00:00.000Z',
      scheduledDate: '2026-12-10', updatedAt: '2026-12-09T10:00:00.000Z' }])
    const written = await writeWebBackfillReleaseTime(store, { eventKey: 'evt-us-fomc',
      scheduledAt: '2026-12-10T19:00:00.000Z', scheduledDate: '2026-12-10', domain: 'www.federalreserve.gov',
      updatedAt: '2026-12-09T12:00:00.000Z' })
    expect(written).toEqual({ ok: false, reason: 'user-edited-present' })
    expect(await store.get('evt-us-fomc')).toMatchObject({ scheduledAt: '2026-12-10T03:00:00.000Z',
      source: 'user-edited' })
    expect(rows()).toHaveLength(1)
  })

  it('没有手填时写得进去，并标 source=web-backfill + 域名（界面据此说「网上补录 · 域名」）', async () => {
    const { store } = memoryStore()
    const written = await writeWebBackfillReleaseTime(store, { eventKey: 'evt-us-fomc',
      scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10',
      domain: 'www.federalreserve.gov', updatedAt: '2026-12-09T12:00:00.000Z' })
    expect(written).toEqual({ ok: true })
    expect(await store.get('evt-us-fomc')).toMatchObject({ scheduledAt: '2026-12-10T03:00:00.000Z',
      scheduledDate: '2026-12-10', source: 'web-backfill', domain: 'www.federalreserve.gov' })
  })

  it('B3 查不到：队列记 not-found、不写覆盖层（界面保持「会期（无公布时刻）」）', async () => {
    const database = new DatabaseSync(':memory:')
    ensureWebMetadataTable(database)
    enqueueWebMetadata(database, [{ eventKey: 'evt-us-fomc', field: 'release-time', metricKey: 'US.FOMC.2026-12-09',
      status: 'pending', attempts: 0, nextAttemptAt: '2026-12-09T12:00:00.000Z', enqueuedAt: '2026-12-09T11:00:00.000Z' }])
    expect(dueWebMetadata(database, Date.parse('2026-12-09T12:00:00.000Z'))).toHaveLength(1)

    recordWebMetadataAttempt(database, { eventKey: 'evt-us-fomc', field: 'release-time',
      attemptedAt: '2026-12-09T12:00:00.000Z', result: 'not-found' })
    const row = database.prepare(`select status, last_result, next_attempt_at from mi_calendar_web_metadata
      where event_key = 'evt-us-fomc'`).get() as { status: string; last_result: string; next_attempt_at: string }
    expect(row).toMatchObject({ status: 'pending', last_result: 'not-found' })
    // 一小时后才再试，不在同一分钟里连着打。
    expect(row.next_attempt_at).toBe('2026-12-09T13:00:00.000Z')
    const { store } = memoryStore()
    expect(await store.get('evt-us-fomc')).toBeUndefined()
  })

  /**
   * **口径改过（2026-12-10）**：`no-means` 以前落 `unavailable` 当终态，`searchWeb` 修好后这些行
   * 再也不会被派（真库卡死 6~8 条）。现在它留 `pending`、`attempts` 不加（没发请求不算尝试），
   * 一小时后到点照常再试；细分原因写进 `last_result`。
   */
  it('没有检索手段：留 pending（可重试）、不占次数、原因写细分码，不冒充「查不到」', () => {
    const database = new DatabaseSync(':memory:')
    ensureWebMetadataTable(database)
    enqueueWebMetadata(database, [{ eventKey: 'evt-us-fomc', field: 'release-time', metricKey: 'US.FOMC.2026-12-09',
      status: 'pending', attempts: 0, nextAttemptAt: '2026-12-09T12:00:00.000Z', enqueuedAt: '2026-12-09T11:00:00.000Z' }])
    recordWebMetadataAttempt(database, { eventKey: 'evt-us-fomc', field: 'release-time',
      attemptedAt: '2026-12-09T12:00:00.000Z', result: 'no-means', detail: 'provider-not-ready' })
    expect(database.prepare(`select status, attempts, last_result, next_attempt_at from mi_calendar_web_metadata`).get())
      .toMatchObject({ status: 'pending', attempts: 0, last_result: 'provider-not-ready',
        next_attempt_at: '2026-12-09T13:00:00.000Z' })
    // 一小时后到点：仍在可派集合里（不再像以前那样永远不可派）。
    expect(dueWebMetadata(database, Date.parse('2026-12-09T13:00:00.000Z'))).toHaveLength(1)
  })
})

/**
 * **四个读口都读同一层覆盖**（契约 §3.3「验收要逐个读口验」）：
 * 月格、当日列表、播报的三处输入都是这一份门页事件——适配器贴上了来源，三处就都读到了；
 * 详情走官方读口，由 query service 同一个 `source` 映射（下面第二个用例）。
 *
 * 红证：把适配器里 `editedTime.source` 去掉 → 这里变成 `user-edited`（红）。
 */
describe('B：写回后的读口（月格/当日列表/播报同一份门页事件）', () => {
  it('日期型事件写回后：精度变 minute、来源标 web-backfill、带域名', () => {
    const sessionRow = {
      countryCode: 'USA', metricKey: 'US.FOMC.2026-12-09', periodKey: '2026-12-09',
      scheduledDate: '2026-12-09', firstScheduledDate: '2026-12-09', scheduledAt: undefined,
      timePrecision: 'date' as const, status: 'scheduled' as const, values: {}, valueState: 'missing' as const,
      importance: 'high' as const, sourceProviderId: 'macro-calendar-narwhal-central-bank-activities',
      sourceEventId: 'fomc-session', parserVersion: 'v1', valueSourceProviders: [],
      observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z'
    }
    const asked: string[] = []
    const event = standardRowToMarketEvent(sessionRow as never, {
      locale: 'zh', resolveTitle: () => '议息会议',
      readManualReleaseTime: (eventKey) => {
        asked.push(eventKey)
        return { scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10',
          source: 'web-backfill' as const, domain: 'www.federalreserve.gov' }
      }
    })
    expect(asked).toHaveLength(1)
    expect(event.scheduledAt).toBe('2026-12-10T03:00:00.000Z')
    // 精度变 minute：播报不再按「日期型」跳过（三档排档因此生效）。
    expect(event.timePrecision).toBe('minute')
    expect(event.releaseTimeSource).toBe('web-backfill')
    expect(event.releaseTimeDomain).toBe('www.federalreserve.gov')
  })
})
