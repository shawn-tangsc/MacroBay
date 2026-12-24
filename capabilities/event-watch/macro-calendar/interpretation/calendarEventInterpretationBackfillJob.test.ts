import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../contracts/marketCalendarEventContracts'
import {
  calendarBackfillLogFields, createCalendarInterpretationOnRelease,
  type CalendarInterpretationBackfillLogLine
} from './calendarEventInterpretationBackfillJob'

/**
 * 高档补生成作业（R36 #34 第二半的「自动」那半）。
 *
 * 2026-12-10 事故之后，候选来自**有效事件读口**（月页/详情同一份）：已发布 + 合并后的实际值 +
 * 高档。判据四组：只挑这三样、已解读不再花调用、一轮有上限、先过滤再截断（不许空转）。
 */
const now = '2026-12-10T03:00:00.000Z'
/**
 * 夹具的发布时刻：**相对 now 刚过去几分钟**（新口径只认「发布后 45 分钟内」的场次）。
 * 以前这些夹具写的是几天前/几小时后——那是「扫整月」时代的形状，现在会被窗口挡掉。
 */
const FRESH = { at: (minutesAgo: number): string => new Date(Date.parse(now) - minutesAgo * 60_000).toISOString() }

function event(over: Partial<MarketCalendarEvent> & Pick<MarketCalendarEvent, 'eventNameKey' | 'periodKey'>): MarketCalendarEvent {
  const periodKey = String(over.periodKey)
  return {
    // 标准行的键（读者那一侧用它）：夹具沿用「指标码.RELEASE.期次」形状，断言才不必全改；
    // 「身份来自标准行、不是自己拼的」由下面那条 uuid 夹具单独钉住。
    eventKey: `${String(over.eventNameKey)}.RELEASE.${/^\d{4}-\d{2}$/u.test(periodKey)
      ? periodKey.replace(/^(\d{4})-(\d{2})$/u, '$1-M$2') : periodKey}`,
    title: over.eventNameKey,
    countryCode: 'US', countryName: '美国', eventType: 'economic-indicator',
    importance: 'high', releaseStatus: 'published',
    scheduledAt: FRESH.at(5),
    consensus: { displayValue: '3.7%' }, providerPrevious: { displayValue: '3.6%' },
    providerActual: { displayValue: '3.7%' },
    source: 'unspecified', sourceObservedAt: now, coverage: 'observed-unverified',
    ...over
  } as MarketCalendarEvent
}

function harness(rows: readonly MarketCalendarEvent[], overrides: Readonly<{
  byKey?: (eventKey: string) => MarketCalendarEvent | undefined
  read?: (input: { eventKey: string }) => { state: string }
  blockedToday?: (input: { eventKey: string }) => { blocked: boolean; latestGeneratedAt?: string }
  backfill?: (input: { eventKey: string }, facts?: unknown) => Promise<{ state: string }>
  batchSize?: number
}> = {}) {
  const backfilled: Array<{ eventKey: string; facts: unknown }> = []
  const logs: CalendarInterpretationBackfillLogLine[] = []
  const monthsRead: string[] = []
  const schedules: unknown[] = []
  const job = createCalendarInterpretationOnRelease(
    {
      readEffectiveMonth: (input) => { monthsRead.push(input.month); return [...rows] },
      ...(overrides.byKey === undefined ? {} : { readEventByKey: (input) => overrides.byKey!(input.eventKey) }),
      now: () => now, readLocale: async () => 'zh-CN',
      ...(overrides.batchSize === undefined ? {} : { batchSize: overrides.batchSize }),
      log: (line) => { logs.push(line) },
      interpretation: {
        autoRetryBlock: (input) => overrides.blockedToday?.(input) ?? { blocked: false },
        read: (input) => (overrides.read?.(input) ?? { state: 'absent' }) as never,
        backfill: async (input, facts) => {
          backfilled.push({ eventKey: input.eventKey, facts })
          return (overrides.backfill?.(input, facts) ?? { state: 'ready' }) as never
        }
      }
    }
  )
  return { runOnce: job.runOnce, backfilled, logs, monthsRead, schedules }
}

describe('calendarEventInterpretationBackfill: 只补有效事件里已发布、有实际值的高档', () => {
  it('今天 CPI（published + actual + high）进候选；只有预期的、中低档、还没发布的都不进', async () => {
    const h = harness([
      event({ eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11' }),
      event({ eventNameKey: 'US.CPI.SA.MOM', periodKey: '2026-11' }),
      // 只有预期没有实际值：解读讲不了「这次偏了多少」，不许进候选。
      event({ eventNameKey: 'US.NO_ACTUAL.SA.MOM', periodKey: '2026-11', providerActual: null }),
      event({ eventNameKey: 'US.MEDIUM.SA.MOM', periodKey: '2026-11', importance: 'medium' }),
      event({ eventNameKey: 'US.LOW.SA.MOM', periodKey: '2026-11', importance: 'low' }),
      event({ eventNameKey: 'US.SCHEDULED.SA.MOM', periodKey: '2026-11', releaseStatus: 'scheduled' })
    ])
    await h.runOnce()
    // **一份发布只自动出一条**（用户 2026-12-15）：CPI 组的主测度是年率，月率是同场分项 → 不进自动队列。
    // 月率仍是独立指标、读者点开照样能生成，只是不再各自推一条。
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.CPI.NSA.YOY.RELEASE.2026-M11'])
    for (const entry of h.backfilled) {
      expect(entry.facts).toMatchObject({ actual: '3.7%', metricKey: expect.any(String), periodKey: expect.stringContaining('M') })
    }
  })

  /**
   * **一级/二级也要进候选**（用户 2026-12-14：「出了 high，一级二级也都要」）。
   *
   * 真库事实：`US.PPI.NSA.YOY` 的 `importance_grade` 是 medium、`tierOfMetricKey` 是 2——
   * 以前这里 `importance !== 'high'` 直接 continue，PPI 永远进不了候选。加拿大（表外辖区）
   * 的中档仍不进。红证：把过滤条件改回「只认 high」→ PPI 那条红。
   */
  it('medium 但一级/二级（PPI 年率）进候选；high 照旧；三级/表外辖区不进', async () => {
    const h = harness([
      event({ eventNameKey: 'US.PPI.NSA.YOY', periodKey: '2026-11', importance: 'medium' }),      // 二级
      event({ eventNameKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-11' }),                        // high + 一级
      event({ eventNameKey: 'US.CORE_PCE.NSA.YOY', periodKey: '2026-11' }),                        // high + 未分级
      event({ eventNameKey: 'CA.CONSUMER_PRICE.NONE.YOY', periodKey: '2026-11',
        countryCode: 'CA', importance: 'medium' }),                                                // 表外辖区
      event({ eventNameKey: 'US.SOMETHING.UNTIERED', periodKey: '2026-11', importance: 'low' })
    ], { batchSize: 5 })
    await h.runOnce()
    // 同一天发布：按事件键升序（稳定序）。
    // 这三条各属**不同**的发布组（us-cpi / us-pce / us-ppi），每组这一批只出现一条 → 各留一条；
    // 「一组只留一条」由下面那条 ISM 用例钉住（同组五条只出主指标）。
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual([
      'US.CORE_CPI.NSA.YOY.RELEASE.2026-M11',
      'US.CORE_PCE.NSA.YOY.RELEASE.2026-M11',
      'US.PPI.NSA.YOY.RELEASE.2026-M11'
    ])
    // 事实照样从有效事件取（PPI 那条要带自己的码与值）。
    expect(h.backfilled.at(-1)!.facts).toMatchObject({ metricKey: 'US.PPI.NSA.YOY', actual: '3.7%' })
  })

  it('触发点名的事件直接按 UUID 取事实出稿，不再扫整月候选', async () => {
    const target = event({ eventNameKey: 'US.PCE.SA.YOY', periodKey: '2026-11' })
    const h = harness([], {
      byKey: (eventKey) => eventKey === target.eventKey ? target : undefined
    })
    const report = await h.runOnce([target.eventKey])
    expect(h.monthsRead).toEqual([])
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual([target.eventKey])
    expect(report).toMatchObject({ candidates: 1, generated: 1, skipped: 0 })
  })

  it('已经有解读的不再花调用（先过滤再截断：前三条 ready，第四条仍会被生成）', async () => {
    const ready = new Set(['US.A.RELEASE.1', 'US.B.RELEASE.1', 'US.C.RELEASE.1'])
    const h = harness([
      event({ eventNameKey: 'US.C', periodKey: '1', scheduledAt: FRESH.at(10) }),
      event({ eventNameKey: 'US.B', periodKey: '1', scheduledAt: FRESH.at(15) }),
      event({ eventNameKey: 'US.A', periodKey: '1', scheduledAt: FRESH.at(20) }),
      event({ eventNameKey: 'US.D', periodKey: '1', scheduledAt: FRESH.at(25) })
    ], { read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }), batchSize: 3 })
    const report = await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.D.RELEASE.1'])
    expect(report).toEqual({
      marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL',
      candidates: 4, generated: 1, skipped: 3,
      readyCount: 3, blockedTodayCount: 0, pendingCount: 1, erroredCount: 0
    })
  })

  /**
   * **一份发布只自动出一条**（用户 2026-12-15：ISM 服务业一份发布被切成四条推）。
   *
   * 真机现场：`US.ISM_SERVICES.SA.LEVEL`（主指标）+ 物价/就业/新订单/库存四条分项，
   * 都是 medium 但 `tierOfMetricKey = 2`，于是四条都进了自动范围、各推一条。
   * 判据：造这一组 → 自动产出**恰好 1 条**，且是主指标。红证：去掉折叠 → 5 条（或 4 条分项）。
   */
  it('ISM 服务业（主指标 + 4 分项）→ 自动只出主指标一条', async () => {
    const h = harness([
      event({ eventNameKey: 'US.ISM_SERVICES.SA.LEVEL', periodKey: '2026-11', importance: 'medium' }),
      event({ eventNameKey: 'US.ISM_SERVICES_PRICES.SA.LEVEL', periodKey: '2026-11', importance: 'medium' }),
      event({ eventNameKey: 'US.ISM_SERVICES_EMPLOYMENT.SA.LEVEL', periodKey: '2026-11', importance: 'medium' }),
      event({ eventNameKey: 'US.ISM_SERVICES_NEW_ORDERS.SA.LEVEL', periodKey: '2026-11', importance: 'medium' }),
      event({ eventNameKey: 'US.ISM_SERVICES_INVENTORIES.SA.LEVEL', periodKey: '2026-11', importance: 'medium' })
    ], { batchSize: 5 })
    const report = await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.ISM_SERVICES.SA.LEVEL.RELEASE.2026-M11'])
    expect(report.candidates, '候选也只剩一条：分项不进自动队列').toBe(1)
  })

  it('主测度这一批没有值时，组里留一条（宁出一条分项，也不整场没有解读）', async () => {
    const h = harness([
      // 真库现状：PCE 组主测度是季调码，今天只有未季调码有值。
      event({ eventNameKey: 'US.CORE_PCE.NSA.YOY', periodKey: '2026-11' })
    ], { batchSize: 3 })
    await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.CORE_PCE.NSA.YOY.RELEASE.2026-M11'])
  })

  it('B 月度不再被 40 条藏住：第 45 条的新发布仍被选中（两个月都读）', async () => {
    const rows = Array.from({ length: 44 }, (_, index) => event({
      eventNameKey: `US.OLD_${String(index).padStart(2, '0')}`, periodKey: '2026-11',
      scheduledAt: FRESH.at(30)
    }))
    // 用组里的**主测度**（CPI 年率）：这条用例考的是「月度窗口不许藏住新发布」，
    // 不是「分项要不要自动出」（后者由上面 `isReleasePrimaryMetricKey` 那条钉住）。
    rows.push(event({ eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11' }))
    const ready = new Set(rows.slice(0, 44).map((row) => `${row.eventNameKey}.RELEASE.${row.periodKey!.replace('2026-11', '2026-M11')}`))
    const h = harness(rows, { read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }), batchSize: 3 })
    await h.runOnce()
    expect(h.monthsRead).toEqual(['2026-11', '2026-12'])
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.CPI.NSA.YOY.RELEASE.2026-M11'])
  })

  it('C 每轮一行日志：四个分桶都要有；一轮最多 batchSize 条', async () => {
    const h = harness([
      event({ eventNameKey: 'US.A', periodKey: '1' }),
      event({ eventNameKey: 'US.B', periodKey: '1' }),
      event({ eventNameKey: 'US.C', periodKey: '1' })
    ], { batchSize: 2 })
    const report = await h.runOnce()
    expect(h.backfilled).toHaveLength(2)
    expect(report).toEqual({
      marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL',
      candidates: 3, generated: 2, skipped: 0,
      readyCount: 0, blockedTodayCount: 0, pendingCount: 3, erroredCount: 0
    })
    expect(h.logs).toHaveLength(1)
  })

  /**
   * **定时作业已撤**（用户 2026-12-15：「我不需要你补生成」）。
   * 以前这条断言「每 10 分钟一拍、只写本产品」；现在反过来钉：这个模块**不许**再注册任何 handler/schedule。
   */
  it('不再注册任何定时作业（没有 handler、没有 schedule）', () => {
    const source = readFileSync(join(__dirname, 'calendarEventInterpretationBackfillJob.ts'), 'utf8')
    for (const forbidden of ['registerHandler', 'setSchedule', 'trigger: { kind', 'intervalMs']) {
      expect(source, `自动解读补生成又被排成了定时作业：${forbidden}`).not.toContain(forbidden)
    }
    // 对外仍然只给「一次运行」，由发布到点那条链调。
    expect(source).toContain('createCalendarInterpretationOnRelease')
  })
})

/**
 * 异常不许被静默吞掉（2026-12-10 真机）：三个候选在进模型前抛错，日志只有
 * `candidates:48, generated:0, skipped:3`，没有任何线索。现在第一条错误必须带 eventKey。
 */
describe('补生成：异常留证、且一条出错不拖累其它候选', () => {
  it('一条候选抛错 → 日志 firstError 带事件键与错误消息；同轮其它候选照常生成', async () => {
    const h = harness([
      event({ eventNameKey: 'US.BAD.SA.MOM', periodKey: '2026-11', scheduledAt: FRESH.at(10) }),
      event({ eventNameKey: 'US.GOOD.SA.MOM', periodKey: '2026-11', scheduledAt: FRESH.at(5) })
    ], {
      backfill: async (input) => {
        if (input.eventKey.startsWith('US.BAD')) throw new TypeError('boom-envelope')
        return { state: 'ready' }
      }
    })
    const report = await h.runOnce()
    expect(report).toMatchObject({ candidates: 2, generated: 1, skipped: 1 })
    const line = h.logs[0]!
    expect(line.firstError).toContain('US.BAD.SA.MOM.RELEASE.2026-M11')
    expect(line.firstError).toContain('boom-envelope')
    // 坏的那条没影响好的那条。两条同一天发布 → 按事件键升序（BAD 先、GOOD 后），
    // 所以断言的是**集合**：好那条一定跑过，坏那条一定抛过。
    expect(new Set(h.backfilled.map((entry) => entry.eventKey)))
      .toEqual(new Set(['US.BAD.SA.MOM.RELEASE.2026-M11', 'US.GOOD.SA.MOM.RELEASE.2026-M11']))
  })
})

/**
 * 排序：最近发布优先（2026-12-11 改）。真库形状：11 月一堆已发布旧行 + 今天 12-10 的 CPI。
 * 以前升序、每轮 3 条，CPI 要排 16 轮（约 2.6 小时）才轮到——读者今天想看的正是这几条。
 */
describe('批次名额：今天已失败的行不许白吃名额', () => {
  it('3 条今天已失败 + 1 条今天没试过 → 那条没试过的被选中', async () => {
    const failedToday = new Set(['US.A.RELEASE.1', 'US.B.RELEASE.1', 'US.C.RELEASE.1'])
    const h = harness([
      event({ eventNameKey: 'US.A', periodKey: '1', scheduledAt: FRESH.at(5) }),
      event({ eventNameKey: 'US.B', periodKey: '1', scheduledAt: FRESH.at(10) }),
      event({ eventNameKey: 'US.C', periodKey: '1', scheduledAt: FRESH.at(15) }),
      event({ eventNameKey: 'US.D', periodKey: '1', scheduledAt: FRESH.at(20) })
    ], {
      read: (input) => ({ state: 'failed' }),
      blockedToday: (input) => ({
        blocked: failedToday.has(input.eventKey), latestGeneratedAt: '2026-12-10T19:59:42.371Z'
      }),
      batchSize: 3
    })
    const report = await h.runOnce()
    // 三条已失败的不进批次（只算 skipped），名额留给 D。
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.D.RELEASE.1'])
    expect(report).toMatchObject({ candidates: 4, generated: 1, skipped: 3, readyCount: 0, blockedTodayCount: 3, pendingCount: 1 })
  })
})

describe('候选排序：最近发布优先', () => {
  it('48 个候选里，今天 CPI 的两条必须进这一轮的前 3 条', async () => {
    const rows = Array.from({ length: 46 }, (_, index) => event({
      eventNameKey: `US.OLD_${String(index).padStart(2, '0')}`, periodKey: '2026-10',
      scheduledAt: FRESH.at(35)
    }))
    rows.push(event({ eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', scheduledAt: FRESH.at(5) }))
    // 同场分项：不进候选（一份发布一条），所以候选数是 47 不是 48。
    rows.push(event({ eventNameKey: 'US.CPI.SA.MOM', periodKey: '2026-11', scheduledAt: FRESH.at(5) }))
    const h = harness(rows, { batchSize: 3 })
    const report = await h.runOnce()
    expect(report.candidates).toBe(47)
    // 前 2 条 = 今天 CPI 年率（主指标）+ 最近的两条旧行。
    expect(h.backfilled.slice(0, 3).map((entry) => entry.eventKey)).toEqual([
      'US.CPI.NSA.YOY.RELEASE.2026-M11', 'US.OLD_00.RELEASE.2026-M10', 'US.OLD_01.RELEASE.2026-M10'
    ])
  })

  it('同一发布日按事件键升序定序（稳定，不抖）', async () => {
    const h = harness([
      event({ eventNameKey: 'US.B', periodKey: '2026-11' }),
      event({ eventNameKey: 'US.A', periodKey: '2026-11' })
    ], { batchSize: 1 })
    await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual(['US.A.RELEASE.2026-M11'])
  })
})

/**
 * 整轮一个都不处理（2026-12-11 真机）：`candidates:48, skipped:48`，没有 USAGE、没有
 * NOT_ATTEMPTED、也没有 firstError——因为装配处只转发了三个字段，作业算出来的分桶与
 * firstError 从没进过 app.log。四格分桶是下次一眼定性的唯一线索。
 */
describe('补生成：四格分桶，48 条候选不许被一格全吃', () => {
  it('48 条里 1 条 ready + 4 条今天已失败 → 未试过的那条仍进批次，分桶四格都对得上', async () => {
    const rows = [
      event({ eventNameKey: 'US.READY_00', periodKey: '1' }),
      ...Array.from({ length: 4 }, (_, index) => event({ eventNameKey: `US.BLOCKED_0${index}`, periodKey: '1' })),
      ...Array.from({ length: 43 }, (_, index) => event({ eventNameKey: `US.UNTRIED_${String(index).padStart(2, '0')}`, periodKey: '1' }))
    ]
    const ready = new Set(['US.READY_00.RELEASE.1'])
    const blocked = new Set(rows.slice(1, 5).map((row) => `${row.eventNameKey}.RELEASE.1`))
    const h = harness(rows, {
      read: (input) => ({ state: ready.has(input.eventKey) ? 'ready' : 'absent' }),
      blockedToday: (input) => ({
        blocked: blocked.has(input.eventKey), latestGeneratedAt: '2026-12-10T19:59:42.371Z'
      }),
      batchSize: 3
    })
    const report = await h.runOnce()
    expect(report).toMatchObject({
      candidates: 48, readyCount: 1, blockedTodayCount: 4, pendingCount: 43, erroredCount: 0, skipped: 5, generated: 3
    })
    // 名额没被吃掉：这一轮真的去试了三条没试过的。
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual([
      'US.UNTRIED_00.RELEASE.1', 'US.UNTRIED_01.RELEASE.1', 'US.UNTRIED_02.RELEASE.1'
    ])
    // 第一条被挡的是谁、那行什么时候写的——只记一个数就查不出「谁吃了名额」。
    expect(h.logs[0]!.firstBlocked).toEqual({
      eventKey: 'US.BLOCKED_00.RELEASE.1', generatedAt: '2026-12-10T19:59:42.371Z'
    })
  })

  it('日志字段一处拼：四格分桶 + firstError + firstBlocked 一个不少，没有就不写空字段', async () => {
    const full = calendarBackfillLogFields({
      marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL',
      candidates: 48, generated: 0, skipped: 48,
      readyCount: 1, blockedTodayCount: 6, pendingCount: 41, erroredCount: 0,
      firstError: 'US.CPI.NSA.YOY.RELEASE.2026-M11: TypeError: boom',
      firstBlocked: { eventKey: 'US.CORE_CPI.SA.MOM.RELEASE.2026-M11', generatedAt: '2026-12-10T19:59:42.371Z' }
    })
    expect(Object.keys(full).sort()).toEqual([
      'blockedTodayCount', 'candidates', 'erroredCount', 'firstBlocked', 'firstError',
      'generated', 'pendingCount', 'readyCount', 'skipped'
    ])
    expect(full).toMatchObject({ readyCount: 1, blockedTodayCount: 6, pendingCount: 41, erroredCount: 0 })
    expect(full.firstBlocked).toBe('US.CORE_CPI.SA.MOM.RELEASE.2026-M11@2026-12-10T19:59:42.371Z')

    const clean = calendarBackfillLogFields({
      marker: 'MI_CALENDAR_INTERPRETATION_BACKFILL',
      candidates: 3, generated: 3, skipped: 0,
      readyCount: 0, blockedTodayCount: 0, pendingCount: 3, erroredCount: 0
    })
    expect(Object.keys(clean).sort()).toEqual([
      'blockedTodayCount', 'candidates', 'erroredCount', 'generated', 'pendingCount', 'readyCount', 'skipped'
    ])
  })
})

/**
 * 身份只留一种（2026-12-11）：解读的存储身份是最准表派生的 UUID（读者那一侧读得到的那个键），
 * 作业**不许自己拼** `指标码.RELEASE.期次`——拼了写进去的解读按 UUID 一条都读不到。
 */
describe('存储身份：用标准行给的键，不自己拼', () => {
  it('标准行的 eventKey 是 UUID 时，候选与写入都用它；期次仍留给 revisions 那侧查', async () => {
    const uuid = '0f1e2d3c-4b5a-4968-8776-655443322110'
    const h = harness([
      event({ eventNameKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', eventKey: uuid })
    ])
    await h.runOnce()
    expect(h.backfilled.map((entry) => entry.eventKey)).toEqual([uuid])
    expect((h.backfilled[0]!.facts as { metricKey?: string; periodKey?: string }))
      .toMatchObject({ metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-M11' })
  })
})
