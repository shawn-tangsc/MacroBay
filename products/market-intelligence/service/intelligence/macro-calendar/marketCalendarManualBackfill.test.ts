import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import {
  calendarBackfillDayStateOf, calendarBackfillStateOf, enqueueManualBackfill, enqueueTodayMissingBackfill,
  manualBackfillItemsOf, requestCalendarBackfill, requestTodayBackfill
} from './marketCalendarManualBackfill'
import { calendarEventKeyOfIdentity } from './marketCalendarStandardEventAdapter'
import { evidenceGroupPortFromAskBot } from './calendarEvidenceGroupAttach'

/**
 * **手动触发补采**（用户 2026-12-10；Chief 六条判据）。
 *
 * 这一层要钉的是「按一下 = 进自动那条队列」：
 * ① 三项都缺 → 两张队列表各得到一行、到点＝现在；
 * ② 已在队里再按一次 → 不插第二行（同一身份只有一行），只是把到点提回现在；
 * ③ 次数用满 → 不入队、计数为 0（界面那个数字必须是真的派出去的条数）；
 * ④ 读者手填过时刻 → 时间那一项**不给入口**（判据在读口这一侧，界面不自己判）；
 * ⑤ 已有预期值时预期那颗仍可点（核对），写回侧只并列不覆盖由写入口自己保证；
 * ⑥ 「补今天缺的」的数字 = 实际入队条数。
 */
const eventDate = '2026-12-10'
const now = (): Date => new Date('2026-12-10T00:30:00.000Z')

function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  const rows = [
    { metricKey: 'US.FOMC.2026-12-09', periodKey: 'fomc-a', eventType: 'central-bank-activity' as const,
      valuesJson: '{}' },
    { metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', eventType: 'economic-indicator' as const,
      valuesJson: '{"consensus":"2.9","previous":"3.1"}', sourceLabel: '美国核心 CPI 年率' }
  ]
  for (const row of rows) {
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: row.metricKey, periodKey: row.periodKey, scheduledDate: eventDate,
      firstScheduledDate: eventDate, timePrecision: 'date', status: 'scheduled',
      valuesJson: row.valuesJson, valueState: 'missing', identityKind: 'code',
      sourceProviderId: 'macro-calendar-narwhal-central-bank-activities', sourceEventId: row.periodKey,
      parserVersion: 'v1', observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z',
      ...('sourceLabel' in row ? { sourceLabel: row.sourceLabel } : {}),
      eventType: row.eventType
    })
  }
  return database
}

const identity = (metricKey: string, periodKey: string) => ({ countryCode: 'US', metricKey, periodKey })

const queueCounts = (database: DatabaseSync) => Object.freeze({
  metadata: (database.prepare('select count(*) n from mi_calendar_web_metadata').get() as { n: number }).n,
  backfill: (database.prepare('select count(*) n from mi_calendar_web_backfill').get() as { n: number }).n
})

describe('手动触发补采：进的是自动那条队列', () => {
  it('① 三项都缺 → 两张队列表各得到行，到点＝现在', () => {
    const database = openDatabase()
    const result = enqueueManualBackfill(database, { identity: identity('US.FOMC.2026-12-09', 'fomc-a'), now: now() })
    // 这场是日期型央行活动：时刻缺、预期缺；官网码是会议码（不在待核表里）→ 两项。
    expect(result.byItem).toMatchObject({ 'release-time': 1, consensus: 1 })
    expect(queueCounts(database)).toMatchObject({ metadata: 1, backfill: 1 })
    const metadata = database.prepare('select event_key, field, next_attempt_at from mi_calendar_web_metadata').get() as
      { event_key: string, field: string, next_attempt_at: string }
    expect(metadata).toMatchObject({ field: 'release-time', next_attempt_at: '2026-12-10T00:30:00.000Z' })
    expect(metadata.event_key).toBe(`US|US.FOMC.2026-12-09|fomc-a|${eventDate}`)
    const backfill = database.prepare(`select value_key, measure, next_attempt_at from mi_calendar_web_backfill`).get() as
      { value_key: string, measure: string, next_attempt_at: string }
    expect(backfill).toMatchObject({ measure: 'consensus', next_attempt_at: '2026-12-10T00:30:00.000Z' })
    database.close()
  })

  it('② 已在队里再按一次：不插第二行，只把到点提回现在', () => {
    const database = openDatabase()
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    enqueueManualBackfill(database, { identity: target, now: now() })
    // 作业把它排到一小时后，读者又按了一下。
    database.prepare(`update mi_calendar_web_metadata set next_attempt_at = '2026-12-10T01:30:00.000Z'`).run()
    const second = enqueueManualBackfill(database, { identity: target,
      now: new Date('2026-12-10T00:40:00.000Z') })
    expect(second.byItem).toMatchObject({ 'release-time': 1 })
    expect(queueCounts(database)).toMatchObject({ metadata: 1, backfill: 1 })
    expect((database.prepare('select next_attempt_at from mi_calendar_web_metadata where field = ?')
      .get('release-time') as { next_attempt_at: string }).next_attempt_at).toBe('2026-12-10T00:40:00.000Z')
    database.close()
  })

  it('③ 次数用满：不入队、计数为 0（数字是真的派出去的条数）', () => {
    const database = openDatabase()
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    enqueueManualBackfill(database, { identity: target, now: now() })
    database.prepare(`update mi_calendar_web_metadata set attempts = 6 where field = 'release-time'`).run()
    const again = enqueueManualBackfill(database, { identity: target, now: now(), items: ['release-time'] })
    expect(again.enqueued).toBe(0)
    expect(again.byItem['release-time']).toBeUndefined()
    database.close()
  })

  it('④ 读者手填过时刻：时间那一项不给入口（判据在读口一侧）', () => {
    const database = openDatabase()
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    const eventKey = calendarEventKeyOfIdentity({ countryCode: 'US', metricKey: 'US.FOMC.2026-12-09',
      periodKey: 'fomc-a', firstScheduledDate: eventDate })
    const readReleaseTime = (key: string) => key === eventKey
      ? { source: 'user-edited', scheduledAt: '2026-12-10T03:00:00.000Z' } : undefined
    const state = calendarBackfillStateOf(database, { identity: target, nowMs: now().getTime(), readReleaseTime })
    expect(state.state).toBe('available')
    const timeItem = state.state === 'available' ? state.items.find((entry) => entry.item === 'release-time') : undefined
    expect(timeItem?.available).toBe(false)
    // 手填也算「已有值」的只有那一刻；预期那一项不受影响。
    const consensus = state.state === 'available' ? state.items.find((entry) => entry.item === 'consensus') : undefined
    expect(consensus?.available).toBe(true)
    // 不交读口时按「没填过」算：生产装配必须给（这一条钉住那个参数是必要的）。
    const withoutReader = calendarBackfillStateOf(database, { identity: target, nowMs: now().getTime() })
    expect(withoutReader.state === 'available'
      ? withoutReader.items.find((entry) => entry.item === 'release-time')?.available : undefined).toBe(true)
    database.close()
  })

  it('⑤ 已有盘口/数据商预期：预期那颗仍可点（核对，不覆盖）', () => {
    const database = openDatabase()
    const facts = { countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', eventDate, timePrecision: 'date' as const,
      released: false, userEditedTime: false, consensusPresent: true }
    expect(manualBackfillItemsOf(facts, now().getTime())).toContain('consensus')
    // 已有预期值也还在自动窗口之外（这里判的是「该不该查」，不是「还缺不缺」）。
    expect(manualBackfillItemsOf({ ...facts, consensusPresent: false }, now().getTime())).toContain('consensus')
    database.close()
  })

  it('⑥ 「补今天缺的」的数字 = 实际入队条数（不缺的那条不算）', () => {
    const database = openDatabase()
    // 两条今天的事件：一条缺时刻+预期（日期型），一条已经有时刻、有预期、官网已核实 → 都不缺。
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: 'US.GDP.REAL.QOQ', periodKey: '2026Q3', scheduledDate: eventDate,
      firstScheduledDate: eventDate, timePrecision: 'minute', scheduledAt: `${eventDate}T13:30:00.000Z`,
      status: 'scheduled', valuesJson: '{"consensus":"2.1"}', valueState: 'missing', identityKind: 'code',
      sourceProviderId: 'macro-calendar-narwhal-central-bank-activities', sourceEventId: 'gdp',
      parserVersion: 'v1', observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z',
      eventType: 'economic-indicator'
    })
    const result = enqueueTodayMissingBackfill(database, { now: now() })
    /**
     * 缺的是：FOMC（时刻 + 预期）与 CPI（只有日期、缺时刻）。GDP 那条有时刻、有预期 → 一项都不进
     * （批量入口只收真正的缺口，有值的那天不会被算成「已派」）。
     */
    expect(result.enqueued).toBe(3)
    expect(result.byItem).toMatchObject({ 'release-time': 2, consensus: 1 })
    database.close()
  })

  it('三态：排队中 / 已补 · 域名 / 没查到（读的就是队列行，不另存一份）', async () => {
    const database = openDatabase()
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    expect(calendarBackfillStateOf(database, { identity: target, nowMs: now().getTime(), readReleaseTime: () => undefined })
      .state === 'available').toBe(true)
    await requestCalendarBackfill(database, { identity: target, now: now(), items: ['release-time'] })
    const queued = calendarBackfillStateOf(database, { identity: target, nowMs: now().getTime() })
    expect(queued.state === 'available' ? queued.items.find((entry) => entry.item === 'release-time')?.state : undefined)
      .toBe('queued')
    database.prepare(`update mi_calendar_web_metadata set status = 'found', last_domain = 'www.federalreserve.gov'
      where field = 'release-time'`).run()
    const done = calendarBackfillStateOf(database, { identity: target, nowMs: now().getTime() })
    expect(done.state === 'available' ? done.items.find((entry) => entry.item === 'release-time') : undefined)
      .toMatchObject({ state: 'done', domain: 'www.federalreserve.gov' })
    database.prepare(`update mi_calendar_web_metadata set status = 'unavailable', last_result = 'not-found'`).run()
    const missed = calendarBackfillStateOf(database, { identity: target, nowMs: now().getTime() })
    expect(missed.state === 'available' ? missed.items.find((entry) => entry.item === 'release-time')?.state : undefined)
      .toBe('missed')
    database.close()
  })

  it('按天取数：「缺预期」的那几条与那行的 N 同源（已有预期的不算）', () => {
    const database = openDatabase()
    // 两条都在 2026-12-10：FOMC 那条预期缺，CPI 那条 values_json 里有 consensus。
    const day = calendarBackfillDayStateOf(database, { date: eventDate, nowMs: now().getTime(),
      readReleaseTime: () => undefined })
    expect(day.state).toBe('available')
    const events = day.state === 'available' ? day.events : []
    const consensusOf = (metricKey: string) => events.find((event) => event.metricKey === metricKey)
      ?.items.find((item) => item.item === 'consensus')
    // 缺预期：有入口、consensusPresent=false —— 那行的 N 与列表行尾按钮都只认这一条。
    expect(consensusOf('US.FOMC.2026-12-09')).toMatchObject({ available: true, consensusPresent: false })
    // 已有预期：仍可点（核对），但**不算缺口**（`consensusPresent=true`）。
    expect(consensusOf('US.CPI.NSA.YOY')).toMatchObject({ available: true, consensusPresent: true })
    const missing = events.filter((event) => event.items.some((entry) =>
      entry.item === 'consensus' && entry.available && entry.consensusPresent !== true))
    expect(missing.map((event) => event.metricKey)).toEqual(['US.FOMC.2026-12-09'])
    database.close()
  })

  it('派单当场建小弟：任务键稳定（不带时间/次数），同一任务重拍落回同一只', async () => {
    const database = openDatabase()
    const ensureTask = vi.fn(async (task: { taskKey: string }) => ({ memberId: `m-${task.taskKey}`, taskKey: task.taskKey }))
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    const first = await requestCalendarBackfill(database, { identity: target, now: now(),
      members: { ensureTask } as never })
    // 这一场两条（时刻 + 预期）→ 两个小弟；键＝`补什么|事件键`。
    expect(first.enqueued).toBe(2)
    expect(ensureTask).toHaveBeenCalledTimes(2)
    const keys = ensureTask.mock.calls.map((call) => (call[0] as { taskKey: string }).taskKey)
    expect(keys).toEqual(['release-time|US|US.FOMC.2026-12-09|fomc-a|2026-12-10',
      'consensus|US|US.FOMC.2026-12-09|fomc-a'])
    // 再按一次（队列已排到一小时后）：仍复用同一个键，不出现带时间的新键。
    await requestCalendarBackfill(database, { identity: target, now: new Date('2026-12-10T00:40:00.000Z'),
      members: { ensureTask } as never })
    const again = ensureTask.mock.calls.slice(2).map((call) => (call[0] as { taskKey: string }).taskKey)
    expect(again).toEqual(keys)
    database.close()
  })

  it('接了小弟实体时，「补今天缺的」也逐条建（与单条同一个键）', async () => {
    const database = openDatabase()
    const ensureTask = vi.fn(async (task: { taskKey: string }) => ({ memberId: 'm', taskKey: task.taskKey }))
    const result = await requestTodayBackfill(database, { now: now(), members: { ensureTask } as never })
    if (result.state !== 'queued') throw new Error('今天该有可派的条目')
    expect(result.enqueued).toBeGreaterThan(0)
    expect(ensureTask).toHaveBeenCalledTimes(result.enqueued)
    database.close()
  })

  /**
   * **「没手段」不是终态**（2026-12-10 真机）：`searchWeb` 修好后，早先被写成
   * `unavailable / no-means` 的行既不入队也不计数，读者点「补今天缺的」看起来像没反应。
   * 现在手动点一次就重开，并且**算进 N**（N 是真入队数）。
   */
  it('`no-means` 的 unavailable 行：手动点一次重开成 pending，并算进 N', async () => {
    const database = openDatabase()
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    await requestCalendarBackfill(database, { identity: target, now: now() })
    // 造出旧口径的存量形状：unavailable + 细分码，attempts 1。
    database.prepare(`update mi_calendar_web_metadata set status = 'unavailable', attempts = 1,
        last_result = 'host-hook-missing', next_attempt_at = ?`).run('2026-12-09T00:00:00.000Z')
    database.prepare(`update mi_calendar_web_backfill set status = 'unavailable', attempts = 1,
        last_result = 'search-disabled', next_attempt_at = ?`).run('2026-12-09T00:00:00.000Z')
    const reopened = await requestCalendarBackfill(database, { identity: target,
      now: new Date('2026-12-10T00:40:00.000Z') })
    expect(reopened.enqueued).toBe(2)
    const metadata = database.prepare(`select status, attempts, next_attempt_at from mi_calendar_web_metadata`).get() as
      { status: string; attempts: number; next_attempt_at: string }
    expect(metadata).toMatchObject({ status: 'pending', attempts: 1, next_attempt_at: '2026-12-10T00:40:00.000Z' })
    expect(database.prepare(`select status from mi_calendar_web_backfill`).get())
      .toMatchObject({ status: 'pending' })
    database.close()
  })

  it('次数用满（`attempts-exhausted`）：手动点也不重开', async () => {
    const database = openDatabase()
    const target = identity('US.FOMC.2026-12-09', 'fomc-a')
    await requestCalendarBackfill(database, { identity: target, now: now() })
    // 次数还剩（2/6）：这样「不重开」只可能来自 last_result 那道判据，不是次数用完挡住的。
    database.prepare(`update mi_calendar_web_metadata set status = 'unavailable', attempts = 2,
        last_result = 'attempts-exhausted'`).run()
    const again = await requestCalendarBackfill(database, { identity: target, now: now(), items: ['release-time'] })
    expect(again.enqueued).toBe(0)
    expect(database.prepare(`select status from mi_calendar_web_metadata where field = 'release-time'`).get())
      .toMatchObject({ status: 'unavailable' })
    database.close()
  })

  it('标准表里没有这一条：拒绝（不给假入口），也不入队', async () => {
    const database = openDatabase()
    const state = calendarBackfillStateOf(database, { identity: identity('US.NOT.THERE', 'x'), nowMs: now().getTime() })
    expect(state).toMatchObject({ state: 'unavailable', reasonCode: 'unknown-event' })
    const result = await requestCalendarBackfill(database, { identity: identity('US.NOT.THERE', 'x'), now: now() })
    expect(result).toMatchObject({ state: 'unavailable', enqueued: 0 })
    database.close()
  })
})

/**
 * **一件事一个群**（用户 2026-12-11）：只有读者手动派的那一条建群，群名写进这一条任务；
 * 建群失败只是「群未建·原因」，**一次已经入队的取证照常跑**。自动那一拍根本不带这个口。
 */
describe('手动派单才建群', () => {
  const cpi = identity('US.CPI.NSA.YOY', '2026-11')

  it('手动派一条 → 只请一次建群，群名写到这一条共识行上，名字用源标题', async () => {
    const database = openDatabase()
    const requestGroup = vi.fn(async (_: Readonly<{ eventName?: string; nowMs: number }>) =>
      ({ state: 'created' as const, groupName: '取证·美国核心 CPI 年率' }))
    const result = await requestCalendarBackfill(database, { identity: cpi, now: now(),
      requestGroup, items: ['consensus'] })

    expect(result.enqueued).toBe(1)
    expect(requestGroup).toHaveBeenCalledTimes(1)
    expect(requestGroup.mock.calls[0][0]).toMatchObject({ eventName: '美国核心 CPI 年率' })
    const row = database.prepare(`select group_name from mi_calendar_web_backfill
      where value_key = 'US|US.CPI.NSA.YOY|2026-11' and measure = 'consensus'`).get() as { group_name: string }
    expect(row.group_name).toBe('取证·美国核心 CPI 年率')
    database.close()
  })

  it('回执解析不出/超时 → 不写群名、只记一行原因，取证照常排队（不入队才算失败）', async () => {
    const database = openDatabase()
    const log = vi.fn()
    const result = await requestCalendarBackfill(database, { identity: cpi, now: now(), log,
      requestGroup: async () => ({ state: 'unavailable' as const, reason: 'group-reply-missing' }),
      items: ['consensus'] })

    expect(result.enqueued, '群没建成，取证仍要在队里').toBe(1)
    const row = database.prepare(`select status, group_name from mi_calendar_web_backfill
      where value_key = 'US|US.CPI.NSA.YOY|2026-11' and measure = 'consensus'`).get() as
      { status: string; group_name: string | null }
    expect(row).toMatchObject({ status: 'pending', group_name: null })
    expect(log).toHaveBeenCalledWith('warn', 'macro-calendar.evidence-group.unavailable',
      expect.objectContaining({ reason: 'group-reply-missing' }))
    database.close()
  })

  it('只查时刻/官网（这一单没有值）→ 不建群：群里没人在等一个值', async () => {
    const database = openDatabase()
    const requestGroup = vi.fn(async () => ({ state: 'created' as const, groupName: '取证·不该出现' }))
    const result = await requestCalendarBackfill(database, { identity: cpi, now: now(),
      requestGroup, items: ['release-time'] })
    expect(result.enqueued).toBe(1)
    expect(requestGroup).not.toHaveBeenCalled()
    database.close()
  })

  it('没接建群口 → 队列照旧（不建群不是失败）', async () => {
    const database = openDatabase()
    const result = await requestCalendarBackfill(database, { identity: cpi, now: now(), items: ['consensus'] })
    expect(result.enqueued).toBe(1)
    const row = database.prepare(`select group_name from mi_calendar_web_backfill`).get() as { group_name: string | null }
    expect(row.group_name).toBeNull()
    database.close()
  })

  it('「补今天缺的」一任务一群：3 条要补 → 3 次建群请求、3 行各带自己的群名', async () => {
    const database = openDatabaseThreeEvents()
    // 每次建群回一个带指标名的群名（真实那一侧由 calendarEvidenceGroup 按事件名生成）。
    const requestGroup = vi.fn(async (input: Readonly<{ eventName?: string; nowMs: number }>) =>
      ({ state: 'created' as const, groupName: `取证·${input.eventName ?? '00:30'}` }))
    const result = await requestTodayBackfill(database, { now: now(), requestGroup })

    expect(result).toMatchObject({ state: 'queued', enqueued: 3 })
    expect(requestGroup, '一任务一群：三条要补就是三个群').toHaveBeenCalledTimes(3)
    expect(requestGroup.mock.calls.map(([input]) => input.eventName).sort())
      .toEqual(['美国 PPI 年率', '美国初请失业金人数', '美国核心 CPI 年率'])
    const groups = database.prepare(`select value_key, group_name from mi_calendar_web_backfill
      where measure = 'consensus'`).all() as Array<{ value_key: string; group_name: string }>
    groups.sort((left, right) => left.value_key.localeCompare(right.value_key))
    expect(groups).toHaveLength(3)
    expect(groups).toEqual([
      { value_key: 'US|US.CPI.NSA.YOY|2026-11', group_name: '取证·美国核心 CPI 年率' },
      { value_key: 'US|US.JOBLESS_CLAIMS_INITIAL.SA.COUNT|2026-12', group_name: '取证·美国初请失业金人数' },
      { value_key: 'US|US.PPI.NSA.YOY|2026-11', group_name: '取证·美国 PPI 年率' }
    ])
    database.close()
  })

  it('一批里某一条建群失败：只管那一条（不写群名、记原因），另外两条照常建成', async () => {
    const database = openDatabaseThreeEvents()
    const log = vi.fn()
    const requestGroup = vi.fn(async (input: Readonly<{ eventName?: string; nowMs: number }>) =>
      input.eventName === '美国 PPI 年率'
        ? { state: 'unavailable' as const, reason: 'timeout' }
        : { state: 'created' as const, groupName: `取证·${input.eventName}` })
    const result = await requestTodayBackfill(database, { now: now(), requestGroup, log })

    expect(result, '建群失败不许吞掉任何一条取证').toMatchObject({ state: 'queued', enqueued: 3 })
    const groups = database.prepare(`select value_key, status, group_name from mi_calendar_web_backfill
      where measure = 'consensus'`).all() as Array<{ value_key: string;
        status: string; group_name: string | null }>
    groups.sort((left, right) => left.value_key.localeCompare(right.value_key))
    expect(groups.map((row) => [row.value_key, row.status, row.group_name])).toEqual([
      ['US|US.CPI.NSA.YOY|2026-11', 'pending', '取证·美国核心 CPI 年率'],
      ['US|US.JOBLESS_CLAIMS_INITIAL.SA.COUNT|2026-12', 'pending', '取证·美国初请失业金人数'],
      ['US|US.PPI.NSA.YOY|2026-11', 'pending', null]
    ])
    expect(log).toHaveBeenCalledWith('warn', 'macro-calendar.evidence-group.unavailable',
      expect.objectContaining({ reason: 'timeout', objectKey: 'US|US.PPI.NSA.YOY|2026-11' }))
    database.close()
  })
})


/**
 * **平台入口接进来的形状**（Chief 2026-12-12，照 `a9045e6c7`）：产品侧只接
 * `askOtherBot({ botName, goal })`，目标固定是主 Bot；这一层把三态和 `GROUP:` 解析仍交给
 * `calendarEvidenceGroup` 一处。**建群失败一律旁路**：不许把已经入队的取证判成失败。
 */
describe('生产口径：不建群', () => {
  it('① 手动派一条（不注入建群口）→ 0 次建群请求、group_name NULL、任务链两行都在', async () => {
    const database = openDatabase()
    const cpi = identity('US.CPI.NSA.YOY', '2026-11')
    const calls: Array<Readonly<{ step: string; status: string }>> = []
    const result = await requestCalendarBackfill(database, { identity: cpi, now: now(), items: ['consensus'],
      evidenceTask: (input) => { calls.push(input); return true } })

    expect(result.enqueued).toBe(1)
    const row = database.prepare(`select status, group_name from mi_calendar_web_backfill
      where value_key = 'US|US.CPI.NSA.YOY|2026-11'`).get() as { status: string; group_name: string | null }
    expect(row).toMatchObject({ status: 'pending', group_name: null })
    expect(calls.map((call) => call.step), '任务链照跑：accepted → working').toEqual(['accepted', 'working'])
    database.close()
  })

  it('② 一批 3 条（不注入建群口）→ 0 次建群请求、三行全 NULL、任务链仍是 3 对', async () => {
    const database = openDatabaseThreeEvents()
    const steps: string[] = []
    await requestTodayBackfill(database, { now: now(),
      evidenceTask: (input) => { steps.push(input.step); return true } })
    const rows = database.prepare(`select group_name from mi_calendar_web_backfill
      where measure = 'consensus'`).all() as Array<{ group_name: string | null }>
    expect(rows).toHaveLength(3)
    expect(rows.every((row) => row.group_name === null)).toBe(true)
    expect(steps.filter((step) => step === 'accepted')).toHaveLength(3)
    expect(steps.filter((step) => step === 'working')).toHaveLength(3)
    database.close()
  })
})

describe('平台入口接进来的建群口', () => {
  it('① 注入这个形状且回执有 GROUP: → 三条任务三次请求，三行各带自己的群名', async () => {
    const database = openDatabaseThreeEvents()
    const asked: Array<Readonly<{ botName: string; goal: string }>> = []
    const groupNameOf = (goal: string): string => /群名「([^」]+)」/.exec(goal)?.[1] ?? ''
    const requestGroup = evidenceGroupPortFromAskBot(async (goal) => {
      asked.push(goal)
      // 回执只认整行 GROUP:<群名>：把这一单自己要的群名回给调用方（真实那一侧由主 Bot 建群后回同一串）。
      return { ok: true as const, text: `好的，已建群。\nGROUP:${groupNameOf(goal.goal)}`, status: 'ok' as const }
    })
    const result = await requestTodayBackfill(database, { now: now(), requestGroup })

    expect(result).toMatchObject({ state: 'queued', enqueued: 3 })
    expect(asked, '三条要补 = 三次建群请求').toHaveLength(3)
    expect(new Set(asked.map((goal) => goal.botName)), '目标只许是主 Bot，不写字面量').toEqual(new Set(['小道童一卦']))
    const planned = asked.map((goal) => groupNameOf(goal.goal))
    expect(new Set(planned).size, '三条任务的群名必须能区分').toBe(3)
    expect(planned.every((name) => name.startsWith('取证·'))).toBe(true)
    const groups = database.prepare(`select group_name from mi_calendar_web_backfill
      where measure = 'consensus'`).all() as Array<{ group_name: string }>
    expect(new Set(groups.map((row) => row.group_name)), '每行的群名就是它自己那一单的').toEqual(new Set(planned))
    database.close()
  })

  it('重放同一条：不新建第二个群，群名按库里那一串（标准 §2 P1）', async () => {
    const database = openDatabase()
    const cpi = identity('US.CPI.NSA.YOY', '2026-11')
    const requestGroup = vi.fn(async (_input: Readonly<{ eventName?: string; nowMs: number }>) => {
      // 第一次按下去是 00:30 的群；若重算会变成另一个名字（时分不同），这里故意回一个带时分差的名字。
      return { state: 'created' as const, groupName: '取证·美国核心 CPI 年率' }
    })
    await requestCalendarBackfill(database, { identity: cpi, now: now(), requestGroup, items: ['consensus'] })
    const first = database.prepare(`select group_name from mi_calendar_web_backfill
      where value_key = 'US|US.CPI.NSA.YOY|2026-11'`).get() as { group_name: string }

    // 读者再按一次（同一任务重放）：到点提回现在，但**不许再建群**、群名不许变。
    const again = await requestCalendarBackfill(database, {
      identity: cpi, now: new Date('2026-12-10T09:00:00.000Z'), requestGroup, items: ['consensus'] })
    expect(again.enqueued).toBe(1)
    expect(requestGroup, '重放不新建群').toHaveBeenCalledTimes(1)
    const second = database.prepare(`select group_name from mi_calendar_web_backfill
      where value_key = 'US|US.CPI.NSA.YOY|2026-11'`).get() as { group_name: string }
    expect(second.group_name).toBe(first.group_name)
    database.close()
  })

  it('③ 迟到回执（补问才拿到 GROUP:）→ 队列行照样写群名', async () => {
    const database = openDatabase()
    const cpi = identity('US.CPI.NSA.YOY', '2026-11')
    let asked = 0
    // 首问只有一句客气话、没有 GROUP:；补问才回整行 —— 与 `groupCreate` 的真机形状一致。
    const askOtherBot = async (_goal: Readonly<{ botName: string; goal: string }>) => {
      asked += 1
      return asked === 1
        ? { ok: true as const, text: '好的，我去建。', status: 'ok' as const }
        : { ok: true as const, text: 'GROUP:取证·美国核心 CPI 年率', status: 'ok' as const }
    }
    const result = await requestCalendarBackfill(database, { identity: cpi, now: now(), items: ['consensus'],
      requestGroup: evidenceGroupPortFromAskBot(askOtherBot) })

    expect(result.enqueued).toBe(1)
    expect(asked, '首问 + 一次补问').toBe(2)
    const row = database.prepare(`select group_name from mi_calendar_web_backfill
      where value_key = 'US|US.CPI.NSA.YOY|2026-11'`).get() as { group_name: string }
    expect(row.group_name, '迟到回执也是回执：群名照样落这一行').toBe('取证·美国核心 CPI 年率')
    database.close()
  })

  it('② 平台回 quota-exceeded / ask-bot-unavailable → 三行都不带群名、取证全在、没有一条判失败', async () => {
    for (const code of ['quota-exceeded', 'ask-bot-unavailable']) {
      const database = openDatabaseThreeEvents()
      const log = vi.fn()
      const requestGroup = evidenceGroupPortFromAskBot(async () => ({ ok: false as const, code }))
      const result = await requestTodayBackfill(database, { now: now(), requestGroup, log })

      expect(result, `${code}：一条取证都不许丢`).toMatchObject({ state: 'queued', enqueued: 3 })
      const rows = database.prepare(`select status, group_name from mi_calendar_web_backfill
        where measure = 'consensus'`).all() as Array<{ status: string; group_name: string | null }>
      expect(rows.map((row) => [row.status, row.group_name]), `${code}：全是排队中、都没有群名`)
        .toEqual([['pending', null], ['pending', null], ['pending', null]])
      // 每一条各留一行原因（一任务一群，失败也按条记），原因就是平台给的那个码。
      expect(log.mock.calls.filter(([, event, fields]) => event === 'macro-calendar.evidence-group.unavailable'
        && (fields as { reason?: string }).reason === code)).toHaveLength(3)
      database.close()
    }
  })
})


/**
 * **任务链**（Chief 2026-12-12）：一次手动派单 → 每条值两行（accepted → working），
 * 建群成功的那几条 working 带群名；与 W7 尝试行并存，不合成一条。
 */
describe('手动派单的任务链', () => {
  it('一批 3 条：3 次 accepted、3 次 working，成群的带群名', async () => {
    const database = openDatabaseThreeEvents()
    const calls: Array<Readonly<{ requestKey: string; status: string; step: string; groupName?: string }>> = []
    const evidenceTask = (input: Readonly<{ requestKey: string; status: string; step: string
      groupName?: string }>): boolean => { calls.push(input); return true }
    const requestGroup = vi.fn(async (input: Readonly<{ eventName?: string; nowMs: number }>) =>
      ({ state: 'created' as const, groupName: `取证·${input.eventName ?? '00:30'}` }))
    await requestTodayBackfill(database, { now: now(), requestGroup, evidenceTask })

    expect(calls.filter((call) => call.step === 'accepted')).toHaveLength(3)
    const working = calls.filter((call) => call.step === 'working')
    expect(working).toHaveLength(3)
    expect(working.every((call) => call.status === 'running')).toBe(true)
    expect(working.every((call) => call.groupName !== undefined)).toBe(true)
    // 任务身份与小弟/尝试行同一拼法：`consensus|<国家>|<码>|<期次>`。
    expect(new Set(calls.map((call) => call.requestKey)))
      .toEqual(new Set(['consensus|US|US.CPI.NSA.YOY|2026-11',
        'consensus|US|US.JOBLESS_CLAIMS_INITIAL.SA.COUNT|2026-12',
        'consensus|US|US.PPI.NSA.YOY|2026-11']))
    database.close()
  })
})

/** 三条都要补预期（一任务一群要能数到 3）：同一天、都有测试行、都没有 consensus。 */
function openDatabaseThreeEvents(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  const rows = [
    { metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', title: '美国核心 CPI 年率' },
    { metricKey: 'US.PPI.NSA.YOY', periodKey: '2026-11', title: '美国 PPI 年率' },
    { metricKey: 'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT', periodKey: '2026-12', title: '美国初请失业金人数' }
  ]
  for (const row of rows) {
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: row.metricKey, periodKey: row.periodKey, scheduledDate: eventDate,
      firstScheduledDate: eventDate, timePrecision: 'minute', scheduledAt: `${eventDate}T13:30:00.000Z`,
      status: 'scheduled', valuesJson: '{"previous":"1.0"}', valueState: 'missing', identityKind: 'code',
      sourceProviderId: 'macro-calendar-bls', sourceEventId: row.periodKey, sourceLabel: row.title,
      parserVersion: 'v1', observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z',
      eventType: 'economic-indicator'
    })
  }
  return database
}
