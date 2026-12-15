import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { writeWebBackfillValue } from './marketCalendarWebBackfill'
import { pushAfterFound } from './marketCalendarWebBackfillPush'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { readStandardCalendarMonth } from './marketCalendarStandardMonthRead'
import { standardRowToMarketEvent } from './marketCalendarStandardEventAdapter'
import { selectLandedReleases } from '../signals/macroEventLandedNotifier'
import { withoutWebBackfillActuals } from './marketCalendarWebBackfill'
import { runWebBackfillTick, type WebBackfillAnalyst, type WebBackfillAnalystReply } from './marketCalendarWebBackfillDispatch'
import { buildCalendarValueFilledRequest } from './calendarValueFilledJudge'
import { ensureWebBackfillTables } from './marketCalendarWebBackfill'
import { createWebBackfillAnalystFromLookup } from './marketCalendarWebBackfillLookup'
import type { CalendarReleaseValueLookup } from '../release-lookup/calendarReleaseValueLookup'

/**
 * **调度那一半的判据**（Chief 2026-12-07 交给日历侧的四条）：
 * ① 到点后确实调了一次分析师，参数含期次与缺的测度；② 失败 → 一小时后再试一次；
 * ③ 满 24 小时不再调（`expired`）；④ 同时刻两条待补 → 一次只调一条。
 *
 * 红证写在每条用例里：mock 一次都不调 → ① 红；去掉 hourly 重排 → ② 红；不挡 24h → ③ 红；
 * `maximumPerTick` 改成 2 → ④ 红。
 */
const releaseAt = '2026-12-07T05:00:00.000Z'
const metricKey = 'US.CPI.NSA.YOY'
const valueKey = `US|${metricKey}|2026-11`

const minutesAfter = (minutes: number): Date => new Date(Date.parse(releaseAt) + minutes * 60_000)

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(db)
  for (const [periodKey, scheduledAt] of [['2026-11', releaseAt], ['2026-10', '2026-11-13T05:00:00.000Z']] as const) {
    upsertCalendarStandardRow(db, {
      countryCode: 'US', metricKey, periodKey, scheduledDate: scheduledAt.slice(0, 10),
      scheduledAt, timePrecision: 'minute', status: 'published',
      valuesJson: JSON.stringify({ previous: '2.7%', consensus: '2.9%' }),
      sourceProviderId: 'macro-calendar-bls', sourceEventId: `release-${periodKey}`, parserVersion: 'test-v1',
      observedAt: '2026-12-07T05:01:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z',
      dataObservedAt: '2026-12-07T05:01:00.000Z', eventType: 'economic-indicator'
    })
  }
  return db
}

const foundReply = (value = '3.1%'): WebBackfillAnalystReply => Object.freeze({
  kind: 'found' as const, value, sourceType: 'agent-web' as const,
  sourceUrl: 'https://www.bls.gov/news.release/cpi.nr0.htm', fetchedAt: '2026-12-07T05:12:00.000Z',
  snippet: `The Consumer Price Index rose ${value} over the last 12 months.`
})

const statusOf = (db: DatabaseSync): string => (db.prepare(
  `select status from mi_calendar_web_backfill where value_key = ? and measure = 'actual'`).get(valueKey) as { status: string }).status

/** 队列行（actual 那一条）：收口时看 `status` 与 `last_result`。 */
const queueRowOf = (db: DatabaseSync): { status: string; last_result?: string } => db.prepare(
  `select status, last_result from mi_calendar_web_backfill where value_key = ? and measure = 'actual'`).get(valueKey) as
  { status: string; last_result?: string }

/** 源在这一刻把实际值写进标准行（与真机同一条事实：`values_json.actual`）。 */
const landActualValue = (db: DatabaseSync, value: string): void => {
  const row = db.prepare(`select values_json from mi_calendar_events where metric_key = ? and period_key = '2026-11'`)
    .get(metricKey) as { values_json: string }
  db.prepare(`update mi_calendar_events set values_json = ? where metric_key = ? and period_key = '2026-11'`)
    .run(JSON.stringify({ ...(JSON.parse(row.values_json) as Record<string, string>), actual: value }), metricKey)
}

/**
 * **共识要在发布前 24 小时就进队**（2026-12-10 真机 CPI 查出的结构性缺口）：
 * 扫描窗以前只看到「现在」，有时间时刻的发布在发布前永远扫不进来，于是「发布前 24 小时起」这条
 * 口径从来没生效过——等它进窗时共识只剩收尾那 10 分钟。
 *
 * 红证：把扫描上界改回 `now` → 这一条红（一行都不入队）。
 */
describe('共识回补的扫描窗', () => {
  it('发布还有 20 小时：共识先进队（到点＝现在），实际值/前值仍被判据挡掉', async () => {
    const db = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(db)
    const futureRelease = '2026-12-11T05:00:00.000Z'
    upsertCalendarStandardRow(db, {
      countryCode: 'US', metricKey, periodKey: '2026-12', scheduledDate: futureRelease.slice(0, 10),
      scheduledAt: futureRelease, timePrecision: 'minute', status: 'scheduled',
      valuesJson: JSON.stringify({ previous: '2.7%' }),
      sourceProviderId: 'macro-calendar-bls', sourceEventId: 'release-2026-12', parserVersion: 'test-v1',
      observedAt: '2026-12-10T09:00:00.000Z', firstSeenAt: '2026-12-10T09:00:00.000Z',
      eventType: 'economic-indicator'
    })
    const askAnalyst = vi.fn(async () => ({ kind: 'not-found' as const, reason: 'none' }))
    // 「现在」＝发布前 20 小时：共识窗口（发布前 24 小时起）已经开了。
    const outcome = await runWebBackfillTick(db, {
      now: () => new Date(Date.parse(futureRelease) - 20 * 60 * 60_000), askAnalyst })
    expect(outcome.enqueued).toBe(1)
    const rows = db.prepare(`select measure, status from mi_calendar_web_backfill where value_key = ?`).all(`US|${metricKey}|2026-12`)
    expect(rows).toMatchObject([{ measure: 'consensus' }])
    // 只派一条：这一拍派出去的是共识那一条（分析师确实被调了一次）。
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    expect((askAnalyst.mock.calls[0] as unknown as [Record<string, unknown>])[0]).toMatchObject({ measure: 'consensus' })
    db.close()
  })
})

describe('日历 → 分析师 的调度', () => {
  it('① 到点后调一次分析师：参数带期次与缺的测度，拿到值后走写回', async () => {
    const db = database()
    const askAnalyst = vi.fn(async () => foundReply())
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })

    expect(askAnalyst).toHaveBeenCalledTimes(1)
    const [request] = askAnalyst.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(request).toMatchObject({ countryCode: 'US', metricKey, periodKey: '2026-11', releaseAt, measure: 'actual' })
    expect(request.known).toEqual({ previous: '2.7%', consensus: '2.9%' })
    expect(outcome.dispatched).toMatchObject({ measure: 'actual', result: 'found' })
    // 值落进回补列（源值列一字不动）
    const row = db.prepare(`select values_json, web_backfill_json from mi_calendar_events
      where metric_key = ? and period_key = '2026-11'`).get(metricKey) as { values_json: string; web_backfill_json: string }
    expect(JSON.parse(row.values_json)).toEqual({ previous: '2.7%', consensus: '2.9%' })
    expect(JSON.parse(row.web_backfill_json).actual.value).toBe('3.1%')
    expect(statusOf(db)).toBe('found')
    db.close()
  })

  it('② 失败 → 一小时后重排再试一次（不在同一分钟里连着打）', async () => {
    const db = database()
    const askAnalyst = vi.fn<WebBackfillAnalyst>(async () => ({ kind: 'not-found', reason: 'no page' }))
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    // 同分钟再 tick：还没到下一次可尝试时刻，不调
    await runWebBackfillTick(db, { now: () => minutesAfter(12), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    // 满一小时：再调一次
    await runWebBackfillTick(db, { now: () => minutesAfter(71), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(2)
    db.close()
  })

  /**
   * **值晚到之后队列必须收口**（2026-12-16 真机：PPI 两条假失败）。
   *
   * 入队时值还没到（发布 + 10 分钟），值 30 分钟后由源落库；队列却每小时继续派 analyst 上网找，
   * 每次 not-found 都在殿上写一行失败。判据：值已在 → 不再派、行以 `value-present` 收口、
   * 殿上这一拍一行都不新增（收口不能冒充失败，也不能冒充「找到」）。
   */
  it('⑤ 值晚到：下一拍到点不再派，行以 value-present 收口，W7 不写失败行', async () => {
    const db = database()
    const askAnalyst = vi.fn<WebBackfillAnalyst>(async () => ({ kind: 'not-found', reason: 'no page' }))
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true) }
    // 第一拍：发布 +11 分钟，值还没到 → 真派一次（not-found，排到 +1 小时）
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst, workLog })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    // 值在发布后 30 分钟才由源落库（2026-12-15 PPI 就是这一档）
    landActualValue(db, '5.7%')
    // 第二拍：+1 小时到点，值已到 —— 不许再派
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(71), askAnalyst, workLog })
    expect(askAnalyst, '值已到还派 analyst 上网找').toHaveBeenCalledTimes(1)
    expect(outcome.dispatched).toBeUndefined()
    expect(queueRowOf(db)).toMatchObject({ status: 'found', last_result: 'value-present' })
    // 殿上不再新增：这一拍一行都没写（第一拍那行是它自己没找到，留作历史）
    expect(workLog.webBackfillRecorded).toHaveBeenCalledTimes(1)
    expect(workLog.webBackfillRecorded.mock.calls[0]![0]).toMatchObject({ state: 'failed', reasonCode: 'not-found' })
    db.close()
  })

  /**
   * **扫描与认领之间值刚到**（并发 / 重试）：派单入口自己再核一次，不许把这条派出去。
   *
   * 做法：让 `members.ensureTask`（派单前必调、在认领之前）把值写进标准行——正好落在
   * 「派单前复核」与「认领」之间那一瞬，判据若只查一次就会派出去。
   */
  it('⑥ 认领这瞬值刚落地 → 入口再核一次，不调分析师、不写殿行', async () => {
    const db = database()
    const askAnalyst = vi.fn(async () => foundReply())
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true) }
    const members = {
      ensureTask: vi.fn(async () => { landActualValue(db, '5.7%'); return { memberId: 'member-1' } }),
      settle: vi.fn(async () => undefined)
    }
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst,
      workLog, members: members as never })
    expect(askAnalyst).not.toHaveBeenCalled()
    expect(outcome.dispatched).toBeUndefined()
    expect(outcome.closed).toBe(1)
    expect(queueRowOf(db)).toMatchObject({ status: 'found', last_result: 'value-present' })
    expect(workLog.webBackfillRecorded).not.toHaveBeenCalled()
    db.close()
  })

  it('③ 满 24 小时不再调，状态收成 expired', async () => {
    const db = database()
    const askAnalyst = vi.fn(async () => ({ kind: 'not-found' as const, reason: 'no page' }))
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(24 * 60 + 1), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    expect(statusOf(db)).toBe('expired')
    expect(outcome.expired).toBeGreaterThanOrEqual(1)
    db.close()
  })

  it('④ 一次只放一条：同时刻两条待补，只调一条', async () => {
    const db = database()
    // 同一次时刻的另一条发布（核心 CPI），两条都到点、都缺 actual
    upsertCalendarStandardRow(db, {
      countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-11',
      scheduledDate: releaseAt.slice(0, 10), scheduledAt: releaseAt, timePrecision: 'minute', status: 'published',
      valuesJson: JSON.stringify({ previous: '3.3%', consensus: '3.1%' }),
      sourceProviderId: 'macro-calendar-bls', sourceEventId: 'release-core-2026-11', parserVersion: 'test-v1',
      observedAt: '2026-12-07T05:01:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z',
      dataObservedAt: '2026-12-07T05:01:00.000Z', eventType: 'economic-indicator'
    })
    const askAnalyst = vi.fn(async () => foundReply())
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    // 队列里确实排了两条，但这一轮只派一条
    const pending = db.prepare(`select count(*) n from mi_calendar_web_backfill`).get() as { n: number }
    expect(pending.n).toBe(2)
    expect(outcome.dispatched).toBeDefined()
    db.close()
  })

  it('超时：分析师不回话也算一次尝试，按小时重排（不让 tick 挂住）', async () => {
    const db = database()
    const askAnalyst: WebBackfillAnalyst = async (_request, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    })
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst, timeoutMs: 5 })
    expect(outcome.dispatched).toMatchObject({ result: 'timeout' })
    expect(statusOf(db)).toBe('pending')
    db.close()
  })
})

describe('检索口 → 调度认的三种结论（有值 / 网上没有 / 没有可用手段）', () => {
  const request = (): { countryCode: string; metricKey: string; periodKey: string; releaseAt: string
    measure: 'actual'; known: Record<string, string> } => ({
    countryCode: 'US', metricKey, periodKey: '2026-11', releaseAt, measure: 'actual', known: {}
  })

  it('有值：证据翻成写回输入；期次与指标码原样交给检索口', async () => {
    const lookup = vi.fn<CalendarReleaseValueLookup>(async () => ({
      state: 'found' as const,
      evidence: {
        value: '3.1%', url: 'https://www.bls.gov/cpi', domain: 'www.bls.gov',
        fetchedAt: '2026-12-07T05:12:00.000Z', snippet: 'CPI rose 3.1% year over year.',
        period: '2026-11', metricKey
      }
    }))
    const ask = createWebBackfillAnalystFromLookup({ lookup })
    const reply = await ask(request(), new AbortController().signal)
    expect(reply).toMatchObject({
      kind: 'found', value: '3.1%', sourceUrl: 'https://www.bls.gov/cpi',
      fetchedAt: '2026-12-07T05:12:00.000Z'
    })
    // 检索口收到的是这条发布的身份与期次（不许拿别的期次顶替）
    expect((lookup.mock.calls[0] as unknown as [Record<string, unknown>])[0]).toMatchObject({
      country: 'US', metricKey, period: '2026-11', measure: 'actual'
    })
  })

  it('网上没有 → not-found（按小时重试）；没有可用手段 → no-means（不空转）', async () => {
    const notFound = createWebBackfillAnalystFromLookup({
      lookup: async () => ({ state: 'unavailable' as const, reason: 'not-found' as const })
    })
    expect(await notFound(request(), new AbortController().signal))
      .toMatchObject({ kind: 'not-found', reason: 'not-found' })
    // 宿主没给 searchWeb：lookup 是 undefined → no-means（不是 not-found）
    const noMeans = createWebBackfillAnalystFromLookup({ lookup: undefined })
    expect(await noMeans(request(), new AbortController().signal))
      .toMatchObject({ kind: 'no-means' })
    // 接线了但开关/授权/供应商不满足：也是 no-means（等开关，不是等新内容）
    const notEnabled = createWebBackfillAnalystFromLookup({
      lookup: async () => ({ state: 'unavailable' as const, reason: 'not-enabled' as const })
    })
    expect(await notEnabled(request(), new AbortController().signal))
      .toMatchObject({ kind: 'no-means', reason: 'not-enabled' })
    // 四档细分原因（2026-12-10）：都算「没手段」，但**理由原样带出去**，不许折成一个词。
    for (const reason of ['host-hook-missing', 'search-disabled', 'not-authorized', 'provider-not-ready'] as const) {
      const analyst = createWebBackfillAnalystFromLookup({
        lookup: async () => ({ state: 'unavailable' as const, reason })
      })
      expect(await analyst(request(), new AbortController().signal), reason)
        .toMatchObject({ kind: 'no-means', reason })
    }
  })

  it('队列 `last_result` 写细分原因（不再是笼统的 no-means）', async () => {
    const db = database()
    const analyst = createWebBackfillAnalystFromLookup({
      lookup: async () => ({ state: 'unavailable' as const, reason: 'host-hook-missing' as const })
    })
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst: analyst })
    // 口径改过（2026-12-10）：没手段留 pending（可重试），只把细分原因写进 last_result。
    expect(db.prepare(`select status, last_result from mi_calendar_web_backfill where measure = 'actual'`).get())
      .toMatchObject({ status: 'pending', last_result: 'host-hook-missing' })
    db.close()
  })
})

describe('「没手段」是可重试态：不占次数、不停手', () => {
  it('tick 遇 no-means：行留 pending、attempts 不变、last_result 写细分码', async () => {
    const db = database()
    const analyst = createWebBackfillAnalystFromLookup({
      lookup: async () => ({ state: 'unavailable' as const, reason: 'provider-not-ready' as const })
    })
    // 队列表由 tick 的 ensure 建；这里先建一次，好在派单之前读 attempts。
    ensureWebBackfillTables(db)
    const before = db.prepare(`select attempts from mi_calendar_web_backfill where measure = 'actual'`).get() as
      { attempts: number } | undefined
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst: analyst })
    const row = db.prepare(`select status, attempts, last_result from mi_calendar_web_backfill
      where measure = 'actual'`).get() as { status: string; attempts: number; last_result: string }
    expect(row).toMatchObject({ status: 'pending', attempts: before?.attempts ?? 0,
      last_result: 'provider-not-ready' })
    db.close()
  })

  it('手段恢复后同一行会被再派（不必等新事件）', async () => {
    const db = database()
    const noMeans = createWebBackfillAnalystFromLookup({
      lookup: async () => ({ state: 'unavailable' as const, reason: 'search-disabled' as const })
    })
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst: noMeans })
    // 一小时后到点：换成「手段可用」的分析师，这一行应真的被派出去。
    const askAnalyst = vi.fn(async () => foundReply())
    await runWebBackfillTick(db, { now: () => minutesAfter(71), askAnalyst })
    expect(askAnalyst).toHaveBeenCalledTimes(1)
    expect(db.prepare(`select status from mi_calendar_web_backfill where measure = 'actual'`).get())
      .toMatchObject({ status: 'found' })
    db.close()
  })
})

describe('端到端：到点 → 调检索 → 写回 → 显示标记、不发通知', () => {
  it('真库 + mock 检索：值写进回补列，valueSources 标网上回补，且不产生偏离通知', async () => {
    const db = database()
    const lookup = vi.fn<CalendarReleaseValueLookup>(async () => ({
      state: 'found' as const,
      evidence: {
        value: '3.1%', url: 'https://www.bls.gov/news.release/cpi.nr0.htm', domain: 'www.bls.gov',
        fetchedAt: '2026-12-07T05:12:00.000Z',
        snippet: 'The Consumer Price Index rose 3.1% over the last 12 months.',
        period: '2026-11', metricKey
      }
    }))
    const askAnalyst = createWebBackfillAnalystFromLookup({ lookup })
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })
    expect(outcome.dispatched).toMatchObject({ result: 'found' })

    const [row] = readStandardCalendarMonth(db, { month: '2026-12' })
    const event = standardRowToMarketEvent(row!, { locale: 'zh', resolveTitle: () => 'CPI 年率' })
    // 标准行的值更新到回补列，显示层用同一字段 + 来源标记
    expect(event.providerActual?.displayValue).toBe('3.1%')
    expect(event.valueSources?.actual).toBe('web-backfill')
    expect(event.webBackfill?.actual?.domain).toBe('www.bls.gov')
    // 偏离通知：同一条发布（3.1% vs 2.9%）本该过阈值，但回补值不进通知
    const asOf = '2026-12-07T05:45:00.000Z'
    expect(selectLandedReleases(withoutWebBackfillActuals([event]), asOf).landings).toEqual([])
    // 写回成功 → 队列收成 found，不再重试（下一小时再 tick 也不调检索）
    expect(statusOf(db)).toBe('found')
    await runWebBackfillTick(db, { now: () => minutesAfter(71), askAnalyst })
    expect(lookup).toHaveBeenCalledTimes(1)
    db.close()
  })

  it('网上没有：不写回、记 not-found、下一小时再试', async () => {
    const db = database()
    const lookup = vi.fn<CalendarReleaseValueLookup>(async () => ({ state: 'unavailable' as const, reason: 'not-found' as const }))
    const askAnalyst = createWebBackfillAnalystFromLookup({ lookup })
    const first = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })
    expect(first.dispatched).toMatchObject({ result: 'not-found' })
    // 没写回：回补列还是空的
    const row = db.prepare(`select web_backfill_json from mi_calendar_events
      where metric_key = ? and period_key = '2026-11'`).get(metricKey) as { web_backfill_json: string | null }
    expect(row.web_backfill_json).toBeNull()
    expect((db.prepare(`select result from mi_calendar_web_backfill_attempt`).all() as { result: string }[])
      .map((entry) => entry.result)).toEqual(['not-found'])
    expect(statusOf(db)).toBe('pending')
    // 满一小时再试一次
    await runWebBackfillTick(db, { now: () => minutesAfter(71), askAnalyst })
    expect(lookup).toHaveBeenCalledTimes(2)
    db.close()
  })

  /**
   * **口径改过（2026-12-10）**：`no-means` 以前落 `unavailable` 当成终态，`searchWeb` 修好后
   * 那些行再也不会被派（真库 6~8 条卡死，读者点了没反应）。现在它留 `pending`：
   * 一小时一拍继续试，**不占次数**（一次请求都没发），直到手段恢复或 24 小时收期。
   */
  it('没有可用手段：留 pending、一小时后再试、不占次数，24 小时后收期', async () => {
    const db = database()
    const askAnalyst = createWebBackfillAnalystFromLookup({ lookup: undefined })
    const first = await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst })
    expect(first.dispatched).toMatchObject({ result: 'no-means' })
    expect(statusOf(db)).toBe('pending')
    const attempts = db.prepare(`select result from mi_calendar_web_backfill_attempt`).all() as { result: string }[]
    expect(attempts.map((row) => row.result)).toEqual(['no-means'])
    expect(db.prepare(`select attempts from mi_calendar_web_backfill where measure = 'actual'`).get())
      .toMatchObject({ attempts: 0 })
    // 一小时后**再试一次**（不再空转写死，但仍只一拍一条）。
    await runWebBackfillTick(db, { now: () => minutesAfter(71), askAnalyst })
    expect((db.prepare(`select count(*) n from mi_calendar_web_backfill_attempt`).get() as { n: number }).n).toBe(2)
    // 满 24 小时：收期。
    await runWebBackfillTick(db, { now: () => minutesAfter(24 * 60 + 1), askAnalyst })
    expect(statusOf(db)).toBe('expired')
    db.close()
  })
})

describe('写回闸门仍然有效', () => {
  it('写回拒绝不合规的值（片段超长 / 值字符集不对）', () => {
    const db = database()
    const base = {
      valueKey, measure: 'actual' as const, releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-12-07T05:12:00.000Z', snippet: 'CPI rose 3.1%.'
    }
    expect(writeWebBackfillValue(db, { ...base, value: '三' })).toEqual({ ok: false, reason: 'invalid-value' })
    expect(writeWebBackfillValue(db, { ...base, snippet: 'x'.repeat(281) }))
      .toEqual({ ok: false, reason: 'snippet-too-long' })
    db.close()
  })
})

/**
 * **补到值之后「该不该推给读者」**（用户 2026-12-11：由丑牛自己判断，不许是规则表）。
 *
 * 五条红证，缺一条就有一档会静默：
 * ① 判断为推 → 真提交一条只送手机的通知，殿行带 `submitted` + 理由；
 * ② 判断为跳过 → **不提交**，但殿行仍有一行（带理由）——「判断过」与「没看」要分得开；
 * ③ 判断不可用（模型失败/没接）→ 不推，殿行记 `judge-unavailable`；
 * ④ 硬闸挡下（本小时已满 3 条）→ **连模型都不问**、不提交，殿行写明是哪条闸；
 * ⑤ 同事件同测度同值不重复推：去重键按「测度=值」指纹，值变了才是新一条。
 */
/**
 * **群名与推送是两条独立的轴**（架构师 2026-12-11）：手动派的那一条失败时殿上要写
 * 「值在群里：<群名>」；自动每 10 分钟一拍不建群，殿行里就不该出现这个键。
 */
describe('手动派单建的群：只随手动那一行走', () => {
  const seedWithGroup = (db: DatabaseSync): void => {
    ensureWebBackfillTables(db)
    db.prepare(`insert into mi_calendar_web_backfill
      (value_key, measure, event_key, release_at, status, attempts, next_attempt_at, group_name)
      values (?,?,?,?,'pending',0,?,?)`)
      .run(valueKey, 'actual', `${valueKey}|actual`, releaseAt, minutesAfter(11).toISOString(), '取证·CPI 年率')
  }

  it('不建群之后：队列行里残留的群名也不进 W7（摘要不再写「值在群里」）', async () => {
    const db = database()
    seedWithGroup(db)
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true) }
    await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => ({ kind: 'not-found' as const, reason: 'no page' }), workLog })
    const entry = workLog.webBackfillRecorded.mock.calls[0][0] as Record<string, unknown>
    expect(entry).toMatchObject({ state: 'failed', reasonCode: 'not-found' })
    expect('groupName' in entry, '群这条线已关：摘要里不许再出现群').toBe(false)
    db.close()
  })

  it('自动每 10 分钟拍出去的：零次建群请求（开关默认关，`calendarEvidenceGroupPolicy` 一处）', async () => {
    const db = database()
    const requestGroup = vi.fn(async () => ({ state: 'created' as const, groupName: '取证·不该建' }))
    const log = vi.fn()
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true) }
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst: async () => foundReply(),
      workLog, requestGroup, log })

    expect(requestGroup, '自动拍不建群：群里没有活人在交接，一小时六拍会把侧栏撑满').not.toHaveBeenCalled()
    expect(log.mock.calls.map((call) => call.slice(0, 2).join(':')))
      .not.toContain('info:macro-calendar.evidence-group.created')
    const row = db.prepare(`select group_name from mi_calendar_web_backfill
      where value_key = ? and measure = 'actual'`).get(valueKey) as { group_name: string | null }
    expect(row.group_name).toBeNull()
    db.close()
  })

  it('自动派的行（group_name 为 NULL）→ W7 那一行不带 groupName', async () => {
    const db = database()
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true) }
    await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => ({ kind: 'not-found' as const, reason: 'no page' }), workLog })
    const entry = workLog.webBackfillRecorded.mock.calls[0][0] as Record<string, unknown>
    expect(entry).toMatchObject({ state: 'failed', reasonCode: 'not-found' })
    expect('groupName' in entry, '自动派的行不许凭空带群名').toBe(false)
    db.close()
  })
})

/**
 * **任务链终态**（Chief 2026-12-12）：补到了才写 `succeeded/final`；没找到这一拍不算完，不得判死。
 * 与 W7 的尝试行并存：任务链看生命周期，尝试行看每一次。
 */
describe('任务链终态', () => {
  it('补到值 → 写一条 succeeded/final，任务键与手动派单同一拼法', async () => {
    const db = database()
    const evidenceTask = vi.fn((_: unknown) => true)
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true), evidenceTask }
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst: async () => foundReply(), workLog })
    expect(evidenceTask).toHaveBeenCalledTimes(1)
    expect(evidenceTask.mock.calls[0][0]).toMatchObject({
      requestKey: `actual|US|${metricKey}|2026-11`, status: 'succeeded', step: 'final',
      objectKey: valueKey })
    db.close()
  })

  it('这一拍没找到 → 不写终态（它还在重试，判死就再也看不出还在跑）', async () => {
    const db = database()
    const evidenceTask = vi.fn((_: unknown) => true)
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true), evidenceTask }
    await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => ({ kind: 'not-found' as const, reason: 'no page' }), workLog })
    expect(evidenceTask).not.toHaveBeenCalled()
    db.close()
  })
})

/**
 * **一次任务一份独立上下文（§3.6）**：只在真派出去那一刻开；没派出去（not-due）一条都不开。
 * 开会话是旁路：开不出来任务照跑、W7 照写、状态不失败。
 */
describe('取证 part：只在真派出时开', () => {
  const partPorts = (id = 'session-1'): { findAgentSessionByAutomationRef: () => Promise<null>
    createAgentSession: (input: { originRef?: string }) => Promise<{ id: string }>
    appendAgentSessionMessages: () => Promise<object> } => ({
    findAgentSessionByAutomationRef: async () => null,
    createAgentSession: async () => ({ id }),
    appendAgentSessionMessages: async () => ({})
  })

  it('① 一次真派 → 恰好一条会话（身份=requestKey@dispatchedAt），终态行带 sessionId、收档一条消息', async () => {
    const db = database()
    const create = vi.fn(async (_input: { originRef?: string }) => ({ id: 'session-1' }))
    const append = vi.fn(async (_input: unknown) => ({}))
    const evidenceTask = vi.fn((_: unknown) => true)
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true), evidenceTask,
      evidencePart: { findAgentSessionByAutomationRef: async () => null, createAgentSession: create,
        appendAgentSessionMessages: append } as never }
    await runWebBackfillTick(db, { now: () => minutesAfter(11), askAnalyst: async () => foundReply(), workLog })

    expect(create, '一次真派只开一条').toHaveBeenCalledTimes(1)
    const originRef = (create.mock.calls[0][0] as { originRef?: string }).originRef ?? ''
    expect(originRef).toBe(`actual|US|${metricKey}|2026-11@${minutesAfter(11).toISOString()}`)
    // 任务链终态行带 sessionId；W7 那行不需要它。
    expect(evidenceTask.mock.calls[0][0]).toMatchObject({ status: 'succeeded', step: 'final',
      sessionId: 'session-1' })
    expect(append, '收档一条系统消息').toHaveBeenCalledTimes(1)
    db.close()
  })

  it('④ 这一拍没派出去（not-due）→ 零条会话：别开空房', async () => {
    const db = database()
    ensureWebBackfillTables(db)
    db.prepare(`insert into mi_calendar_web_backfill
      (value_key, measure, event_key, release_at, status, attempts, next_attempt_at)
      values (?,?,?,?,'pending',0,?)`)
      .run(valueKey, 'actual', `${valueKey}|actual`, releaseAt, minutesAfter(60).toISOString())
    const create = vi.fn(async () => ({ id: 'session-x' }))
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true),
      evidencePart: { findAgentSessionByAutomationRef: async () => null, createAgentSession: create } as never }
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => foundReply(), workLog })

    expect(outcome.dispatched).toBeUndefined()
    expect(create, '没派出去就不许开上下文').not.toHaveBeenCalled()
    db.close()
  })
})

describe('取证 part：开不出来是旁路', () => {
  it('⑤ 开会话抛错 → 任务照跑、W7 照写、状态不失败', async () => {
    const db = database()
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true), evidenceTask: vi.fn((_: unknown) => true),
      evidencePart: { findAgentSessionByAutomationRef: async () => null,
        createAgentSession: async () => { throw new Error('agent-store-unavailable') } } as never }
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => foundReply(), workLog })

    expect(outcome.dispatched?.result, '场地没开不能写成活没干').toBe('found')
    expect(workLog.webBackfillRecorded).toHaveBeenCalledTimes(1)
    expect((workLog.webBackfillRecorded.mock.calls[0][0] as { state?: string }).state).toBe('done')
    // 没有 sessionId → 终态行与收档都不带它，但终态本身照写。
    const final = workLog.evidenceTask.mock.calls[0][0] as Record<string, unknown>
    expect(final).toMatchObject({ status: 'succeeded', step: 'final' })
    expect('sessionId' in final).toBe(false)
    db.close()
  })
})

describe('任务链终态：过期与 refused', () => {
  const seedConsensus = (db: DatabaseSync): void => {
    ensureWebBackfillTables(db)
    /**
     * 这一行测的是「共识还缺」的那条命运：队列行是直接种进去的（绕过入队判据），
     * 所以标准行里的共识也要真的没有——否则派单前复核会按「值已到」把它收口（那是另一条用例）。
     */
    const standard = db.prepare(`select values_json from mi_calendar_events where metric_key = ? and period_key = '2026-11'`)
      .get(metricKey) as { values_json: string }
    const values = JSON.parse(standard.values_json) as Record<string, string>
    delete values.consensus
    db.prepare(`update mi_calendar_events set values_json = ? where metric_key = ? and period_key = '2026-11'`)
      .run(JSON.stringify(values), metricKey)
    db.prepare(`insert into mi_calendar_web_backfill
      (value_key, measure, event_key, release_at, status, attempts, next_attempt_at)
      values (?,?,?,?,'pending',0,?)`)
      // 比同事件的实际值那行早一分钟：`dueWebBackfill` 按 release_at 升序、一拍只派一条。
      .run(valueKey, 'consensus', `${valueKey}|consensus`,
        new Date(Date.parse(releaseAt) - 60_000).toISOString(), minutesAfter(11).toISOString())
  }

  it('次数用尽/过期 → 补一条 failed/final（任务链不许永远停在 working）', async () => {
    const db = database()
    seedConsensus(db)
    const evidenceTask = vi.fn((_: unknown) => true)
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true), evidenceTask }
    const outcome = await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => ({ kind: 'not-found' as const, reason: 'no page' }), workLog })

    // 共识的窗口在发布后 10 分钟收尾：这一拍之后就再也不派它了 → 任务到此为止。
    expect(outcome.dispatched?.expired).toBe(true)
    expect(evidenceTask).toHaveBeenCalledTimes(1)
    expect(evidenceTask.mock.calls[0][0]).toMatchObject({ status: 'failed', step: 'final',
      reasonCode: 'expired', objectKey: valueKey })
    db.close()
  })

  it('本线不产生 refused：没手段/超时都不写终态，只留着重试', async () => {
    const db = database()
    const evidenceTask = vi.fn((_: unknown) => true)
    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true), evidenceTask }
    await runWebBackfillTick(db, { now: () => minutesAfter(11),
      askAnalyst: async () => ({ kind: 'no-means' as const, reason: 'search-disabled' }), workLog })
    expect(evidenceTask, 'no-means 不是终态：手段修好后还能再派').not.toHaveBeenCalled()
    db.close()
  })
})

/**
 * **补到值之后不再推给读者**（用户 2026-12-15：「而且不做任何推送」）。
 *
 * 原来这一块有四条：判断为推 / 跳过 / 判断不可用 / 被硬闸挡——都在验证「推不推」。
 * 现在这条路**整条停用**（停用调用、保留登记，见 `marketCalendarWebBackfillPush.ts` 开头），
 * 所以这里只留一条反向断言：一次 found 之后既不问模型、也不提交通知。
 * 行为判据的细节在 `marketCalendarWebBackfillPushDisabled.test.ts`。
 */
describe('补到值之后：不再推给读者', () => {
  it('一次 found：判断调用 0 次、提交 0 次（补值只在殿行与详情里可见）', async () => {
    const judgeValueFilled = vi.fn(async () => ({ decision: 'push' as const, reason: '刚补到' }))
    const submitNotification = vi.fn(async () => ({ kind: 'accepted' }))
    const outcome = await pushAfterFound({ judgeValueFilled, submitNotification } as never, {
      row: { valueKey: 'US|US.CPI.NSA.YOY|2026-11', measure: 'actual',
        releaseAt: '2026-12-11T13:30:00.000Z' },
      identity: { metric: 'US.CPI.NSA.YOY', period: '2026-11' },
      value: '3.1%', sourceUrl: 'https://www.bls.gov/cpi.htm',
      attemptedAt: '2026-12-11T13:40:00.000Z',
      nowMs: Date.parse('2026-12-11T13:40:00.000Z')
    } as never)
    expect(judgeValueFilled).not.toHaveBeenCalled()
    expect(submitNotification).not.toHaveBeenCalled()
    expect(outcome.state).toBe('skip')
  })
})
