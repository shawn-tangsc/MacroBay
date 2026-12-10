import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { createMacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { runWebMetadataTick, validateTimeEvidence } from './marketCalendarWebMetadataTick'
import { createZodiacHall, createZodiacHallWriter } from './zodiacHallIndex'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'
import { createWorkLogStore } from '../store/workLogStore'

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

/**
 * **一次一条、零上下文、丑牛落库**（用户 2026-12-10 定稿架构，Chief 五条判据）：
 * ② 任务入参只有这条事件的字段（不带历史、不带别的任务结果）；
 * ③ 任务没有写库能力（它拿到的只有入参，写库发生在这一侧唯一入口）；
 * ④ 校验任一项不合格 → 不写、记原因、按小时重试；⑤ 队列里只留状态、不留内容。
 */
describe('一次性取证任务：入参干净、写库不归它、证据不入队列', () => {
  it('②③ 入参只有 eventKey / metricKey / eventDate，且拿不到任何客户端或写入口', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const seen: Record<string, unknown>[] = []
    const askAnalyst = vi.fn(async (request: Record<string, unknown>) => {
      seen.push(request)
      return { kind: 'not-found' as const }
    })
    await runWebMetadataTick(database, { store, askAnalyst: askAnalyst as never,
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    expect(seen).toHaveLength(1)
    // 入参里不许出现「上一条结果 / 历史 / 客户端」这类东西：只有这三个字段。
    expect(Object.keys(seen[0]!).sort()).toEqual(['eventDate', 'eventKey', 'metricKey'])
    database.close()
  })

  it('④ 证据不合格（片段为空 / URL 不是 https / 日期与瞬时不同天）：不写覆盖层、按小时重试', async () => {
    for (const reply of [
      { kind: 'found' as const, scheduledAt: '2026-12-10T19:00:00.000Z', scheduledDate: '2026-12-10',
        sourceUrl: 'https://www.federalreserve.gov/x', fetchedAt: '2026-12-09T12:00:00.000Z', snippet: '  ' },
      { kind: 'found' as const, scheduledAt: '2026-12-10T19:00:00.000Z', scheduledDate: '2026-12-10',
        sourceUrl: 'http://www.federalreserve.gov/x', fetchedAt: '2026-12-09T12:00:00.000Z', snippet: 'at 2pm' },
      { kind: 'found' as const, scheduledAt: '2026-12-10T19:00:00.000Z', scheduledDate: '2026-12-11',
        sourceUrl: 'https://www.federalreserve.gov/x', fetchedAt: '2026-12-09T12:00:00.000Z', snippet: 'at 2pm' }
    ]) {
      expect(validateTimeEvidence(reply)).toBeDefined()
      const database = openDatabase()
      const { store, rows } = memoryStore()
      const outcome = await runWebMetadataTick(database, { store, askAnalyst: vi.fn(async () => reply),
        now: () => new Date('2026-12-09T12:00:00.000Z') })
      expect(outcome.dispatched).toMatchObject({ result: 'source-error' })
      expect(rows(), '不合格的证据一条都不许写进覆盖层').toHaveLength(0)
      const queue = database.prepare(`select status, next_attempt_at from mi_calendar_web_metadata`).get() as
        { status: string; next_attempt_at: string }
      expect(queue.status).toBe('pending')
      expect(queue.next_attempt_at).toBe('2026-12-09T13:00:00.000Z')
      database.close()
    }
  })

  it('⑤ 队列里只留状态：找到时刻之后，队列行没有片段与网址这些内容', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    await runWebMetadataTick(database, { store, askAnalyst: found(), now: () => new Date('2026-12-09T12:00:00.000Z') })
    const row = database.prepare(`select snippet, source_url, fetched_at, last_domain from mi_calendar_web_metadata`).get() as
      Record<string, unknown>
    expect(row.snippet ?? null, '片段不许进队列状态').toBeNull()
    expect(row.source_url ?? null, '网址不许进队列状态').toBeNull()
    expect(row.fetched_at ?? null).toBeNull()
    // 域名是「结果」的一部分，留着（殿上要看「补到没补到、从哪补的」）。
    expect(row.last_domain).toBe('www.federalreserve.gov')
    database.close()
  })

  it('殿上每一拍留一行，no-means 不落行', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const index = createZodiacHall(database)
    const writer = createZodiacHallWriter(database, () => undefined)
    await runWebMetadataTick(database, { store, askAnalyst: found(), hall: writer,
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(1)
    database.close()
  })
})

/**
 * **殿页面读的是工作日志**（用户 2026-12-10）：薄索引那一行只给「哪一类工作」，
 * 读者真正看到的 feed 是 `mi_work_log`。所以一次取证要在两处都有：索引一行 + 工作日志一行，
 * actor 都是丑牛；`no-means` 两处都不写。
 */
describe('一次取证：殿页面（工作日志）与薄索引各一行', () => {
  it('找到时刻：工作日志一行（丑牛 / web-backfill / 成功），索引一行', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const workLog = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const index = createZodiacHall(database)
    await runWebMetadataTick(database, { store, askAnalyst: found(), workLog,
      hall: createZodiacHallWriter(database, () => undefined), now: () => new Date('2026-12-09T12:00:00.000Z') })
    const rows = database.prepare(`select actor_key, event_kind, status from mi_work_log`).all()
    expect(rows).toEqual([{ actor_key: 'zodiac-ox', event_kind: 'web-backfill', status: 'succeeded' }])
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(1)
    database.close()
  })

  it('没有检索手段（no-means）：工作日志与索引都不落行', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const workLog = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })
    const index = createZodiacHall(database)
    await runWebMetadataTick(database, { store, workLog, hall: createZodiacHallWriter(database, () => undefined),
      now: () => new Date('2026-12-09T12:00:00.000Z'),
      askAnalyst: vi.fn(async () => ({ kind: 'no-means' as const, reason: 'not-enabled' })) })
    expect(database.prepare(`select count(*) n from mi_work_log`).get()).toMatchObject({ n: 0 })
    expect(index.list({ kind: 'web-backfill' })).toHaveLength(0)
    database.close()
  })
})

/**
 * **时间补齐也最多 6 次**（Chief 2026-12-10 时长表）：第 6 次失败之后不再排，
 * 标 `unavailable` + `attempts-exhausted`。红证：去掉 `recordWebMetadataAttempt` 里那段次数判断
 * → 队列还留在 pending（用例红）。
 */
describe('时间补齐：6 次用完就停', () => {
  it('第 6 次失败之后：状态转 unavailable、原因是 attempts-exhausted、不再排时间', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const askAnalyst = vi.fn(async () => ({ kind: 'not-found' as const }))
    // 表由第一拍建出来：先跑一拍（把两条候选入队、派掉一条），再连打到用满 6 次。
    // 每拍把重试时间拨到当下——真实时钟下它们本来就是每小时一次，这里不睡。
    for (let round = 0; round < 6; round += 1) {
      await runWebMetadataTick(database, { store, askAnalyst, now: () => new Date('2026-12-09T12:00:00.000Z') })
      database.prepare(`update mi_calendar_web_metadata set next_attempt_at = '2026-12-09T12:00:00.000Z'
        where status = 'pending'`).run()
    }
    const row = database.prepare(`select status, last_result from mi_calendar_web_metadata`).get() as
      { status: string; last_result: string }
    expect(row).toMatchObject({ status: 'unavailable', last_result: 'attempts-exhausted' })
    expect(askAnalyst).toHaveBeenCalledTimes(6)
    database.close()
  })
})
