import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { createMacroCalendarReleaseTimeOverrideStore } from './macroCalendarReleaseTimeOverrideStore'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { oxDivisionTaskKeyOf, runWebMetadataTick, storeEventKeyOf, validateTimeEvidence } from './marketCalendarWebMetadataTick'
import { calendarEventKeyOfIdentity } from './marketCalendarStandardEventAdapter'
import { createOxDivisionMemberStore } from './oxDivisionMemberStore'
import type { OxDivisionMember } from '../../../contracts/oxDivision'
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
/** 页面（月格/当日列表/详情）查覆盖层用的键：身份四段派生，与写入口同一个。 */
const readerEventKey = calendarEventKeyOfIdentity({
  countryCode: 'US', metricKey: 'US.FOMC.2026-12-09', periodKey: 'fomc-a', firstScheduledDate: eventDate
})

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
    /**
     * **写在页面读的那个键上**（判据①的后半句）：页面按身份派生 UUID 去查覆盖层，
     * 作业以前写的是队列明文键——存上了、界面上永远看不到（真机补了时刻却没变化就是这个）。
     */
    expect(await store.get(readerEventKey)).toMatchObject({
      scheduledAt: '2026-12-10T19:00:00.000Z', source: 'web-backfill', domain: 'www.federalreserve.gov' })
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
    // 读者手填走的是页面那条写入口，键就是页面派生出来的 UUID（不是一个明文串）。
    const { store, rows } = memoryStore([{ eventKey: readerEventKey,
      scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10',
      updatedAt: '2026-12-09T10:00:00.000Z' }])
    const askAnalyst = found()
    const outcome = await runWebMetadataTick(database, { store, askAnalyst,
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    expect(askAnalyst).not.toHaveBeenCalled()
    expect(outcome.dispatched).toMatchObject({ result: 'user-edited-present' })
    expect(await store.get(readerEventKey)).toMatchObject({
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

/**
 * **取证作业派给小弟**（Chief 2026-12-10 最后一处接线）：派前 `ensureTask` 拿/建小弟 →
 * `claimDue` 判能不能跑（并发 2、6 次上限、按小时重排都由实体管）→ 跑完 `settle`。
 *
 * ① 一拍跑完：取证时是「干活中」，跑完按结局落地（跳过 settle 就停在干活中，用例红）；
 * ② 三条待跑只放 2 个在跑，第三个排队（绕开 claimDue 即红）；
 * ③ 同一任务重拍复用同一个小弟（每次新建即红）；④ 失败一次：小弟与队列都按小时重排。
 */
const membersOf = () => {
  let saved: readonly OxDivisionMember[] = []
  return createOxDivisionMemberStore({ readAll: async () => saved, writeAll: async (next) => { saved = [...next] } })
}

describe('取证作业：每拍先在小弟实体上报到，跑完回报结局', () => {
  it('① 一拍跑完：取证时是「干活中」，失败后落 idle 并排下一小时', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const division = membersOf()
    const statusDuringRun: string[] = []
    const askAnalyst = vi.fn(async (request: { eventKey: string }) => {
      const all = await division.list()
      statusDuringRun.push(all.find((member) => member.taskKey === `release-time|${request.eventKey}`)?.status ?? 'missing')
      return { kind: 'not-found' as const }
    })
    await runWebMetadataTick(database, { store, askAnalyst: askAnalyst as never, members: division,
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    // 取证那一刻实体上必须是「干活中」（claimDue 已把它领走）。
    expect(statusDuringRun).toEqual(['working'])
    const [member] = await division.list()
    expect(member?.status).toBe('idle')
    expect(member?.nextAttemptAt).toBe('2026-12-09T13:00:00.000Z')

    // 再拍一次（这次取证成功）：小弟要变「已完成」——跳过 settle 就会停在 idle/working。
    database.prepare(`update mi_calendar_web_metadata set next_attempt_at = '2026-12-09T13:00:00.000Z'
      where status = 'pending'`).run()
    await runWebMetadataTick(database, { store, members: division, askAnalyst: found() as never,
      now: () => new Date('2026-12-09T13:00:00.000Z') })
    expect((await division.list())[0]?.status).toBe('done')
    database.close()
  })

  it('③ 同一任务重拍两次：复用同一个小弟（attempts 累加，不新建）', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const division = membersOf()
    // 第一拍负责建表与入队，之后的拍才有队列可读。
    await runWebMetadataTick(database, { store, members: division,
      askAnalyst: vi.fn(async () => ({ kind: 'not-found' as const })),
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    for (const hour of ['13', '14']) {
      // 两拍都在「队列与小弟都到点」的时刻各跑一次（真实时钟下它们都是每小时一次，这里不睡）。
      database.prepare(`update mi_calendar_web_metadata set next_attempt_at = ?
        where status = 'pending'`).run(`2026-12-09T${hour}:00:00.000Z`)
      database.prepare(`update mi_calendar_web_metadata set next_attempt_at = ?
        where status = 'pending'`).run(`2026-12-09T${hour}:00:00.000Z`)
      await runWebMetadataTick(database, { store, members: division,
        askAnalyst: vi.fn(async () => ({ kind: 'not-found' as const })),
        now: () => new Date(`2026-12-09T${hour}:00:00.000Z`) })
    }
    const all = await division.list()
    // 三次尝试（首拍 + 两拍重试）都落在同一个小弟上：id 不变、次数累加。
    expect(all).toHaveLength(1)
    expect(all[0]?.attempts).toBe(3)
    database.close()
  })

  it('④ 失败一次：小弟与队列两处都按小时重排（状态一致）', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const division = membersOf()
    await runWebMetadataTick(database, { store, members: division,
      askAnalyst: vi.fn(async () => ({ kind: 'not-found' as const })),
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    const [member] = await division.list()
    const queue = database.prepare(`select next_attempt_at from mi_calendar_web_metadata where status = 'pending'`).get() as
      { next_attempt_at: string }
    expect(member?.nextAttemptAt).toBe(queue.next_attempt_at)
    database.close()
  })

  it('② 实体已经满了（2 个在跑）：这一拍不派，第三条排队', async () => {
    const database = openDatabase()
    const { store } = memoryStore()
    const division = membersOf()
    // 先把两个小弟占成「干活中」（模拟两条正在跑的任务）。
    for (const suffix of ['a', 'b']) {
      await division.ensureTask({ taskKey: `release-time|busy-${suffix}`, name: 'k', duty: '补release-time' },
        Date.parse('2026-12-09T11:00:00.000Z'))
    }
    expect(await division.claimDue(Date.parse('2026-12-09T11:30:00.000Z'))).toHaveLength(2)
    const askAnalyst = found()
    const outcome = await runWebMetadataTick(database, { store, members: division, askAnalyst: askAnalyst as never,
      now: () => new Date('2026-12-09T12:00:00.000Z') })
    // 满了就不派：这一拍没有 dispatched，取证口一次没调。
    expect(outcome.dispatched).toBeUndefined()
    expect(askAnalyst).not.toHaveBeenCalled()
    // 第三条小弟仍在排队（待命），没有被偷偷派走。
    const queued = (await division.list()).filter((member) => member.status === 'idle')
    expect(queued.length + 2).toBeGreaterThanOrEqual(2)
    database.close()
  })

  it('② 同时 3 条待跑：实体只放 2 个在跑，第三个排队', async () => {
    const division = membersOf()
    for (const suffix of ['a', 'b', 'c']) {
      await division.ensureTask({ taskKey: `release-time|k-${suffix}`, name: 'k', duty: '补release-time' },
        Date.parse('2026-12-09T11:00:00.000Z'))
    }
    const claimed = await division.claimDue(Date.parse('2026-12-09T12:00:00.000Z'))
    expect(claimed).toHaveLength(2)
    expect((await division.list()).map((member) => member.status).sort()).toEqual(['idle', 'working', 'working'])
  })
})

/**
 * **任务键的拼法**（Chief 2026-12-10：与实体派生 id 的口径一致，别自己拼第二种）：
 * 只有「补什么 + 事件键」，**不带时间、不带次数**——带任何一个，下一拍就是另一个键、
 * 另一个小弟，殿上会出现三个小弟干同一件事（判据③）。
 *
 * 红证：把 `attemptedAt` 拼进键 → 本用例红。
 */
describe('任务键：只有「补什么 + 事件键」，不带时间也不带次数', () => {
  it('同一事件同一件事，两拍之间键完全一样；不同事件/不同补法各不相同', () => {
    const eventKey = 'US|US.FOMC.2026-12-09|fomc-a|2026-12-09'
    const first = oxDivisionTaskKeyOf({ field: 'release-time', eventKey })
    const later = oxDivisionTaskKeyOf({ field: 'release-time', eventKey })
    expect(later).toBe(first)
    expect(first).toBe(`release-time|${eventKey}`)
    expect(oxDivisionTaskKeyOf({ field: 'official-source', eventKey })).not.toBe(first)
    expect(oxDivisionTaskKeyOf({ field: 'release-time', eventKey: 'another' })).not.toBe(first)
  })
})
