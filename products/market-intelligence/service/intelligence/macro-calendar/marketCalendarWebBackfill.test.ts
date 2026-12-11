import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import {
  dueWebBackfill, enqueueWebBackfill, ensureWebBackfillTables, nextWebBackfillAttemptAt, recordWebBackfillAttempt,
  webBackfillEligibility, webBackfillScope, type WebBackfillRelease
} from './marketCalendarWebBackfill'
import { expireWebBackfill, webBackfillQueueSnapshot } from './marketCalendarWebBackfillDispatch'

/**
 * **网上回补待跑表 + 三条判据**（用户 2026-12-07/08）。
 *
 * 三条判据各自钉死：① 经济指标发布 +10 分钟；② 央行活动/金融事件 +5 分钟；
 * ③ 每小时重试、发布 +24 小时截止。
 *
 * 范围（2026-12-08 收窄）：**只有美国**，且经济指标必须是**一/二级**；
 * 三级、未分级、未映射、非美国一律不进队——被挡的原因只记闭集里的词。
 */
const release = (over: Partial<WebBackfillRelease> = {}): WebBackfillRelease => ({
  valueKey: 'US|US.CPI.NSA.YOY|2026-12',
  countryCode: 'US',
  metricKey: 'US.CPI.NSA.YOY',
  eventType: 'economic-indicator',
  releaseAt: '2026-12-07T13:30:00.000Z',
  measure: 'actual',
  hasMeasure: { actual: false, previous: false, consensus: false },
  tier: 1,
  timePrecision: 'minute',
  ...over
})
const at = (iso: string) => Date.parse(iso)

describe('首跳：经济指标 10 分钟、央行活动/金融事件 5 分钟', () => {
  it('经济指标：+9 分钟不进队、+11 分钟进队', () => {
    expect(webBackfillEligibility(release(), at('2026-12-07T13:39:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-due' })
    expect(webBackfillEligibility(release(), at('2026-12-07T13:41:00.000Z')))
      .toEqual({ kind: 'enqueue', dueAt: '2026-12-07T13:40:00.000Z' })
  })

  it('央行活动：+4 分钟不进队、+6 分钟进队', () => {
    const speech = release({ eventType: 'central-bank-activity', tier: undefined,
      valueKey: 'US|evt.fomc|2026-12-07' })
    expect(webBackfillEligibility(speech, at('2026-12-07T13:34:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-due' })
    expect(webBackfillEligibility(speech, at('2026-12-07T13:36:00.000Z')))
      .toEqual({ kind: 'enqueue', dueAt: '2026-12-07T13:35:00.000Z' })
  })

  it('金融事件同 5 分钟；日期型（没有时刻）不进队——没有时刻就没有超时', () => {
    expect(webBackfillEligibility(release({ eventType: 'financial-event', tier: undefined }),
      at('2026-12-07T13:36:00.000Z'))).toMatchObject({ kind: 'enqueue' })
    expect(webBackfillEligibility(release({ timePrecision: 'date' }), at('2026-12-07T14:00:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-due' })
  })
})

describe('范围：只有美国的一/二级指标、美国的央行活动与金融事件', () => {
  it('① 非美国的二级指标 → 不进队（not-us）', () => {
    expect(webBackfillEligibility(release({ countryCode: 'DE', tier: 2 }), at('2026-12-07T13:41:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-us' })
  })

  it('② 美国的未分级指标 → 不进队（not-tiered）', () => {
    expect(webBackfillEligibility(release({ tier: undefined }), at('2026-12-07T13:41:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-tiered' })
    expect(webBackfillEligibility(release({ tier: 3 }), at('2026-12-07T13:41:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-tiered' })
  })

  it('③ 美国的二级指标 → 进队', () => {
    expect(webBackfillEligibility(release({ tier: 2 }), at('2026-12-07T13:41:00.000Z')))
      .toMatchObject({ kind: 'enqueue' })
  })

  it('④ 美国的央行活动 → 进队', () => {
    expect(webBackfillEligibility(release({ eventType: 'central-bank-activity', tier: undefined }),
      at('2026-12-07T13:36:00.000Z'))).toMatchObject({ kind: 'enqueue' })
  })

  it('⑤ 非美国的央行活动 → 不进队（not-us）', () => {
    expect(webBackfillEligibility(release({ countryCode: 'JP', eventType: 'central-bank-activity', tier: undefined }),
      at('2026-12-07T13:36:00.000Z'))).toEqual({ kind: 'skip', reason: 'not-us' })
  })

  it('已经有值 → 不进队（不抢官方/源值）', () => {
    expect(webBackfillEligibility(release({ hasMeasure: { actual: true, previous: false, consensus: false } }), at('2026-12-07T13:41:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'value-present' })
  })
})

describe('重试与截止：每小时一次、24 小时封顶', () => {
  it('③ 下一次可重试 = 上一次 + 1 小时', () => {
    expect(nextWebBackfillAttemptAt('2026-12-07T14:00:00.000Z')).toBe('2026-12-07T15:00:00.000Z')
    expect(webBackfillScope.retryIntervalMs).toBe(60 * 60 * 1_000)
  })

  it('超过发布 +24 小时 → expired（边界：23:59 仍进队）', () => {
    const releaseAt = '2026-12-07T13:30:00.000Z'
    expect(webBackfillEligibility(release({ releaseAt }), at('2026-12-08T13:29:00.000Z')))
      .toMatchObject({ kind: 'enqueue' })
    expect(webBackfillEligibility(release({ releaseAt }), at('2026-12-08T13:31:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'expired' })
  })
})

describe('表：入队幂等、到点取行、审计一行', () => {
  const database = () => {
    const db = new DatabaseSync(':memory:')
    return db
  }
  const row = { valueKey: 'US|US.CPI.NSA.YOY|2026-12', eventKey: 'e1', releaseAt: '2026-12-07T13:30:00.000Z',
    measure: 'actual' as const, status: 'pending' as const, attempts: 0, nextAttemptAt: '2026-12-07T13:40:00.000Z' }

  it('同一 (valueKey, measure) 只排一次；到点才取得到', () => {
    const db = database()
    expect(enqueueWebBackfill(db, [row])).toBe(1)
    expect(enqueueWebBackfill(db, [row])).toBe(0)
    expect(dueWebBackfill(db, at('2026-12-07T13:39:00.000Z'))).toHaveLength(0)
    expect(dueWebBackfill(db, at('2026-12-07T13:41:00.000Z'))).toHaveLength(1)
    db.close()
  })

  it('发布满 24 小时后不再取出来（过期由收尾处理，不在到期查询里混）', () => {
    const db = database()
    enqueueWebBackfill(db, [row])
    expect(dueWebBackfill(db, at('2026-12-08T13:31:00.000Z'))).toHaveLength(0)
    db.close()
  })

  it('审计每次尝试只记一行（同一时刻重复写不叠加）', () => {
    const db = database()
    const attempt = { valueKey: row.valueKey, measure: 'actual' as const,
      attemptedAt: '2026-12-07T14:00:00.000Z', result: 'not-found' as const, domain: 'bls.gov', elapsedMs: 1200 }
    recordWebBackfillAttempt(db, attempt)
    recordWebBackfillAttempt(db, attempt)
    const count = (db.prepare('select count(*) c from mi_calendar_web_backfill_attempt').get() as { c: number }).c
    expect(count).toBe(1)
    db.close()
  })
})
/**
 * **共识（预期）回补的窗口与判据**（用户 2026-12-10；Chief 契约 §2.1）。
 *
 * 三条分开钉：
 * - 窗口不同：发布**前 24 小时**起，发布后 **10 分钟**止（其余测度仍是发布后再补）；
 * - `hasMeasure` 逐测度：有实际值不算「共识已有」，否则有值的那条永远补不到预期；
 * - 日期型共识：没有时刻就锚当天 00:00Z，窗口放到次日 +10 分钟——宁可多试，不在发布前停手。
 *
 * 红证 A1：把窗口末端改成 +1h → 「发布后 30 分钟」那条红。
 * 红证 A2：让 eligibility 回头读「这条发布有没有值」那把尺子 → 「有实际值、无共识」那条红。
 */
describe('共识回补：窗口按测度分、逐测度判有没有值', () => {
  const consensus = (over: Partial<WebBackfillRelease> = {}): WebBackfillRelease =>
    release({ measure: 'consensus', ...over })

  it('发布前 24 小时起：前 25 小时不进队、前 23 小时进队', () => {
    expect(webBackfillEligibility(consensus(), at('2026-12-06T12:30:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-due' })
    expect(webBackfillEligibility(consensus(), at('2026-12-06T14:30:00.000Z')))
      .toEqual({ kind: 'enqueue', dueAt: '2026-12-06T13:30:00.000Z' })
  })

  it('发布后 10 分钟停：+5 分钟还进队、+11 分钟已过期（A1）', () => {
    expect(webBackfillEligibility(consensus(), at('2026-12-07T13:35:00.000Z')))
      .toMatchObject({ kind: 'enqueue' })
    expect(webBackfillEligibility(consensus(), at('2026-12-07T13:41:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'expired' })
    // 这一拍正好卡在边界上：10 分钟仍在窗口内（宁可多试一次，不提前停手）。
    expect(webBackfillEligibility(consensus(), at('2026-12-07T13:40:00.000Z')))
      .toMatchObject({ kind: 'enqueue' })
  })

  it('有实际值、没有共识 → 共识仍进队（A2：别拿「有没有值」一把尺子量三个测度）', () => {
    expect(webBackfillEligibility(consensus({ hasMeasure: { actual: true, previous: true, consensus: false } }),
      at('2026-12-06T14:30:00.000Z'))).toMatchObject({ kind: 'enqueue' })
    // 已经有共识（源的或已抓到的）→ 不再入队。
    expect(webBackfillEligibility(consensus({ hasMeasure: { actual: true, previous: true, consensus: true } }),
      at('2026-12-06T14:30:00.000Z'))).toEqual({ kind: 'skip', reason: 'value-present' })
  })

  it('日期型共识：锚当天 00:00Z，窗口到次日 +10 分钟；日期型的实际值仍不进队', () => {
    const session = consensus({ timePrecision: 'date', releaseAt: '2026-12-09T00:00:00.000Z' })
    // 前 24 小时（12-08 00:00Z）起：早一分钟不进。
    expect(webBackfillEligibility(session, at('2026-12-07T23:59:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-due' })
    expect(webBackfillEligibility(session, at('2026-12-08T00:00:00.000Z')))
      .toMatchObject({ kind: 'enqueue' })
    // 次日 00:10Z 仍在窗口内，+11 分钟过期。
    expect(webBackfillEligibility(session, at('2026-12-10T00:10:00.000Z'))).toMatchObject({ kind: 'enqueue' })
    expect(webBackfillEligibility(session, at('2026-12-10T00:11:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'expired' })
    // 实际值那一路不变：日期型没有时刻就不进队。
    expect(webBackfillEligibility(release({ timePrecision: 'date' }), at('2026-12-09T12:00:00.000Z')))
      .toEqual({ kind: 'skip', reason: 'not-due' })
  })
})

/**
 * **次数用完就停**（Chief 2026-12-10 时长表）：值回补最多 6 次，用满的行不再派，
 * 收尾时标 `unavailable` + `attempts-exhausted`。红证：把 `dueWebBackfill` 里那句
 * `and attempts < ?` 去掉 → 第一条用例红（用满的行又被派出来）。
 */
describe('值回补：6 次用完就停', () => {
  const enqueued = (database: DatabaseSync, attempts: number) => {
    enqueueWebBackfill(database, [{ valueKey: 'US|US.CPI.NSA.YOY|2026-10', eventKey: 'e', releaseAt: '2026-12-09T13:30:00.000Z',
      measure: 'actual', status: 'pending', attempts, nextAttemptAt: '2026-12-09T13:40:00.000Z' }])
    // 入队语句把 attempts 写成 0（第一条永远从 0 开始）；这里直接把次数摆成要验的那一档。
    database.prepare(`update mi_calendar_web_backfill set attempts = ?`).run(attempts)
    return database
  }

  it('已经试满 6 次：不再派；收尾标 attempts-exhausted', async () => {
    const database = new DatabaseSync(':memory:')
    ensureWebBackfillTables(database)
    enqueued(database, 6)
    expect(dueWebBackfill(database, at('2026-12-09T15:00:00.000Z'))).toHaveLength(0)
    // 还没到发布后 24 小时，但次数已满：仍要收成 unavailable，别让它在队里躺着。
    const expired = expireWebBackfill(database, at('2026-12-09T15:00:00.000Z'))
    expect(expired).toBe(1)
    const row = database.prepare(`select status, last_result from mi_calendar_web_backfill`).get() as
      { status: string; last_result: string }
    expect(row).toMatchObject({ status: 'unavailable', last_result: 'attempts-exhausted' })
    database.close()
  })

  it('还差一次（5 次）：照常派', () => {
    const database = new DatabaseSync(':memory:')
    ensureWebBackfillTables(database)
    enqueued(database, 5)
    expect(dueWebBackfill(database, at('2026-12-09T15:00:00.000Z'))).toHaveLength(1)
    database.close()
  })
})

/**
 * 队列自检五桶（用户 2026-12-11）：造五类各一条，五个数各自对得上，且四档相加等于 pending。
 * 不改派单行为——它只是把「这些行活在哪一档」写成一行日志。
 */
describe('队列自检：五桶各一条', () => {
  const now = at('2026-12-09T15:00:00.000Z')
  const at24hAgo = '2026-12-08T14:00:00.000Z'
  const future = '2026-12-09T16:00:00.000Z'
  const past = '2026-12-09T14:00:00.000Z'

  it('dueNow / notYet / exhausted / outOfWindow 各一条，四档相加＝pending', () => {
    const database = new DatabaseSync(':memory:')
    ensureWebBackfillTables(database)
    const seed = (valueKey: string, row: { releaseAt: string; nextAttemptAt: string; attempts: number }) => {
      enqueueWebBackfill(database, [{ valueKey, eventKey: 'e', releaseAt: row.releaseAt,
        measure: 'actual', status: 'pending', attempts: 0, nextAttemptAt: row.nextAttemptAt }])
      database.prepare(`update mi_calendar_web_backfill set attempts = ? where value_key = ?`)
        .run(row.attempts, valueKey)
    }
    seed('US|DUE|1', { releaseAt: '2026-12-09T13:30:00.000Z', nextAttemptAt: past, attempts: 1 })
    seed('US|NOTYET|1', { releaseAt: '2026-12-09T13:30:00.000Z', nextAttemptAt: future, attempts: 1 })
    seed('US|EXHAUSTED|1', { releaseAt: '2026-12-09T13:30:00.000Z', nextAttemptAt: past, attempts: 6 })
    seed('US|OUT|1', { releaseAt: at24hAgo, nextAttemptAt: past, attempts: 1 })
    seed('US|ALSOOUT|1', { releaseAt: at24hAgo, nextAttemptAt: future, attempts: 6 })

    const snapshot = webBackfillQueueSnapshot(database, now)
    // 优先级：次数用满最先算（ALSOOUT 那条 attempts=6，算 exhausted 不算 outOfWindow）。
    expect(snapshot).toEqual({ pending: 5, dueNow: 1, notYet: 1, exhausted: 2, outOfWindow: 1 })
    expect(snapshot.dueNow + snapshot.notYet + snapshot.exhausted + snapshot.outOfWindow).toBe(snapshot.pending)
    database.close()
  })
})
