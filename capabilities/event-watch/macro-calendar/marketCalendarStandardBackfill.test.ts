import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { narwhalSourceEventIdForIdentity, zeroXRouterIndicatorIdentities } from './marketCalendarMetricIdentity'
import { backfillStandardRowsFromObservations, readObservationWatermark, reportWriteFailure } from './marketCalendarStandardBackfill'
import { backfillStandardRowsFromObservationsInBatches } from './marketCalendarStandardBackfillBatches'
import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'

/**
 * 回填的判据：**三类发布各走各的身份，但只问一处分流**。
 *
 * 第一版只写指标行：事件型（讲话、库存、抵押贷款申请这些没有 period 的发布）整类静默消失，
 * 79 条历史数据没有落表、也不在 unmapped 里——读者往前翻就是一段空日历。所以这里钉住的是
 * 「三类都进表」和「跑两遍一样」，不是某一类的细节。
 */

/** 观测表只读这 11 列，其余列与回填无关；列名与真表一致，改列名这里要跟着红。 */
function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table mi_macro_calendar_market_event_observations (
    source_event_id text not null, provider_id text not null, market_fact_key text,
    display_name text not null, country_code text, indicator_id text, event_kind text not null,
    scheduled_date text not null, scheduled_at text not null,
    consensus_json text, provider_previous_json text, provider_actual_json text,
    importance text not null, measure_keys_json text, last_seen_at text)`)
  return database
}

function observe(database: DatabaseSync, input: Readonly<{
  metricKey: string
  periodKey: string
  displayName: string
  scheduledAt: string
  measures?: string
  actual?: string
  lastSeenAt?: string
  /** 源自己的稳定指标 id（数组身份行才有）：显示名登记表按它查。 */
  indicatorId?: string
}>): void {
  database.prepare(`insert into mi_macro_calendar_market_event_observations
    (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
     scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json, importance,
     measure_keys_json, last_seen_at)
    values (?, 'narwhal', ?, ?, 'USA', ?, 'economic-indicator', ?, ?, null, null, ?, 'high', ?, ?)`)
    .run(`event-${input.metricKey}-${input.periodKey}`,
      JSON.stringify(['narwhal', 'macro-calendar-narwhal-economic-data', 'zh',
        JSON.parse(narwhalSourceEventIdForIdentity({ countryCode: 'USA', metricKey: input.metricKey, periodKey: input.periodKey }))]),
      input.displayName, input.indicatorId ?? null, input.scheduledAt.slice(0, 10), input.scheduledAt,
      input.actual === '' ? null
        : input.actual === undefined ? JSON.stringify({ displayValue: '1' }) : JSON.stringify({ displayValue: input.actual }),
      input.measures ?? '["x"]', input.lastSeenAt ?? '2026-11-14T00:00:00.000Z')
}

const standardRows = (database: DatabaseSync) =>
  database.prepare('select metric_key, identity_kind, period_key from mi_calendar_events order by metric_key').all() as Record<string, unknown>[]

describe('从观测表回填标准表', () => {
  it('缺国家的观测不进标准表，但落进未映射表（原因 missing-country），再跑不新增', () => {
    const database = openDatabase()
    // 一条没有国家码的观测（各国央行讲话那类）：1484 条以前既不进表也不进未映射，等于消失。
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, event_kind, scheduled_date,
       scheduled_at, provider_actual_json, importance, measure_keys_json, last_seen_at)
      values ('no-country-1', '0xrouter', null, 'ECB speech', null, 'central-bank-activity', '2026-11-10',
        '2026-11-10T12:00:00.000Z', null, 'high', '[]', '2026-11-14T00:00:00.000Z')`).run()
    ensureCalendarStandardTables(database)
    const first = backfillStandardRowsFromObservations(database, { providerId: '0xrouter', observedAt: '2026-11-16T00:00:00.000Z' })
    expect(first.unmappedMissingCountry).toBe(1)
    // 不进标准表
    expect((database.prepare("select count(*) c from mi_calendar_events where source_event_id = 'no-country-1'")
      .get() as { c: number }).c).toBe(0)
    // 但在未映射表里，原因写清是「身份缺国家」，不是「身份本身坏」
    const unmapped = database.prepare(`select reason, raw_json from mi_calendar_unmapped where source_key = 'no-country-1'`)
      .all() as { reason: string; raw_json: string }[]
    expect(unmapped.map((row) => row.reason)).toEqual(['missing-country'])
    expect(JSON.parse(unmapped[0]!.raw_json)).toMatchObject({ name: 'ECB speech', scheduledDate: '2026-11-10' })
    // 幂等：同一 source_key 重复扫描不重复插入
    backfillStandardRowsFromObservations(database, { providerId: '0xrouter', observedAt: '2026-11-16T00:00:00.000Z' })
    expect((database.prepare("select count(*) c from mi_calendar_unmapped where source_key = 'no-country-1'")
      .get() as { c: number }).c).toBe(1)
  })

  /**
   * **同一概念只留一个码**（用户 / Chief 2026-12-07）：未季调那支不再进标准表。
   *
   * 这条用例钉的是**回放会把它写回来**这个真实现象：2026-12-07 18:28 把库里的
   * `US.PERSONAL_INCOME.NONE.MOM` 停靠后删掉，18:41 重启回放又原样写回两条。所以判据不能只在
   * 一次性迁移里做，必须在写入路径上做——而观测本身不消失，改由「未入标准表」带着值。
   *
   * 红证：把 `marketCalendarSameConceptCodes` 里个人收入那一条删掉 → 本用例红
   * （行又被写进标准表、`supersededSameConcept` 变 0）。
   */
  it('同一概念只留一个码：未季调那支不进标准表，观测停靠进未入标准表并带值', () => {
    const database = openDatabase()
    ensureCalendarStandardTables(database)
    observe(database, { metricKey: 'US.PERSONAL_INCOME.NONE.MOM', periodKey: '2026-10',
      displayName: 'Personal income (MoM)', scheduledAt: '2026-11-25T13:30:00.000Z', actual: '0.7%' })
    const report = backfillStandardRowsFromObservations(database)
    expect(report.supersededSameConcept).toBe(1)
    expect(report.written).toBe(0)
    // 不进标准表
    expect((database.prepare("select count(*) c from mi_calendar_events where metric_key = 'US.PERSONAL_INCOME.NONE.MOM'")
      .get() as { c: number }).c).toBe(0)
    // 但进「未入标准表」，并带上未季调那个值与它对应的标准码（读者仍查得到这个数）
    const parked = database.prepare('select reason, raw_json from mi_calendar_unmapped').all() as { reason: string; raw_json: string }[]
    expect(parked.map((row) => row.reason)).toEqual(['no-standard-row'])
    expect(JSON.parse(parked[0]!.raw_json)).toMatchObject({
      metricKey: 'US.PERSONAL_INCOME.NONE.MOM', supersededBy: 'US.PERSONAL_INCOME.SA.MOM',
      values: { actual: '0.7%' }
    })
    // 幂等：重复回放不新增停靠行、也不再长标准行
    backfillStandardRowsFromObservations(database)
    expect((database.prepare('select count(*) c from mi_calendar_unmapped').get() as { c: number }).c).toBe(1)
    expect((database.prepare("select count(*) c from mi_calendar_events where metric_key = 'US.PERSONAL_INCOME.NONE.MOM'")
      .get() as { c: number }).c).toBe(0)
  })

  it('源内身份行带上源的稳定指标 id（series_id）：显示名登记表按它查，不按身份第一段', () => {
    const database = openDatabase()
    ensureCalendarStandardTables(database)
    observe(database, { metricKey: 'US.UNMAPPED_INDICATOR.NONE.LEVEL', periodKey: '2026-10',
      displayName: 'Something new', scheduledAt: '2026-10-17T15:00:00.000Z', measures: '[]', indicatorId: '9553' })
    backfillStandardRowsFromObservations(database)
    const row = database.prepare("select identity_kind, series_id from mi_calendar_events where metric_key = 'US.UNMAPPED_INDICATOR.NONE.LEVEL'")
      .get() as { identity_kind: string; series_id: string | null }
    expect(row.identity_kind).toBe('source')
    expect(row.series_id).toBe('9553')
  })

  /**
   * **分批回填**（2026-12-18）：整轮一个事务写 1500 行时主线程停 11 秒，所以写要按批、批间让出。
   * 判据：每批不超过 `rowsPerBatch`、每批之后都让出一次、结果与同步回填逐字一致。
   */
  it('分批回填：每批不超过上限、批间让出主循环，结果与同步版一致', async () => {
    const seed = (database: DatabaseSync): void => {
      ensureCalendarStandardTables(database)
      const rows: Array<[string, string, string]> = [
        ['US.CPI.NSA.YOY', '2026-10', '2026-10-15T12:30:00.000Z'],
        ['US.CORE_CPI.NSA.YOY', '2026-10', '2026-10-15T12:30:00.000Z'],
        ['US.PPI.NSA.YOY', '2026-10', '2026-10-16T12:30:00.000Z'],
        ['US.RETAIL_SALES.SA.MOM', '2026-10', '2026-10-17T12:30:00.000Z'],
        ['US.INDUSTRIAL_PRODUCTION.SA.MOM', '2026-10', '2026-10-18T12:30:00.000Z']
      ]
      for (const [metricKey, periodKey, scheduledAt] of rows) {
        observe(database, { metricKey, periodKey, displayName: metricKey, scheduledAt })
      }
    }
    const batched = openDatabase()
    seed(batched)
    let yields = 0
    const chunkSizes: number[] = []
    const report = await backfillStandardRowsFromObservationsInBatches(batched, {
      rowsPerBatch: 2,
      yieldToLoop: async () => { yields += 1 },
      onChunk: (chunk) => { chunkSizes.push(chunk.rows) }
    })
    // 5 行、每批 2 行 → 3 批；每批之后让出一次（最后一批也让出，保证定时器能排上）。
    expect(report.chunks).toBe(3)
    expect(yields).toBe(3)
    expect(chunkSizes).toEqual([2, 2, 1])
    expect(report.written).toBe(5)
    expect(report.maxChunkMs).toBeGreaterThanOrEqual(0)
    // 与同步版同一份结果：行与计数一致（分批不许改变写进去的东西）。
    const sync = openDatabase()
    seed(sync)
    const syncReport = backfillStandardRowsFromObservations(sync)
    expect(report.written).toBe(syncReport.written)
    expect(report.indicator).toBe(syncReport.indicator)
    expect(standardRows(batched)).toEqual(standardRows(sync))
  })

  it('dry-run 一条都不写（库也可能是只读打开的）', () => {
    const database = openDatabase()
    observe(database, { metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10', displayName: 'cpi yoy', scheduledAt: '2026-10-15T12:30:00.000Z' })
    const report = backfillStandardRowsFromObservations(database, { write: false })
    expect(report.indicator).toBe(1)
    expect(report.written).toBe(0)
    expect(database.prepare("select 1 from sqlite_master where name = 'mi_calendar_events'").get()).toBeUndefined()
  })

  it('指标行、事件码行、源内身份行三类都进表', () => {
    const database = openDatabase()
    observe(database, { metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10', displayName: 'cpi yoy', scheduledAt: '2026-10-15T12:30:00.000Z' })
    // 事件型：身份第二段是源给的事件类型、第三段是到分钟的时刻，且**没有 measure**。
    observe(database, { metricKey: 'central-bank-activity', periodKey: '2026-10-16T15:00',
      displayName: 'Petroleum inventories', scheduledAt: '2026-10-16T15:00:00.000Z', measures: '[]' })
    // 有期间但没有值、也翻不成事件码：源内身份，照样显示
    observe(database, { metricKey: 'US.UNMAPPED_INDICATOR.NONE.LEVEL', periodKey: '2026-10',
      displayName: 'Something new', scheduledAt: '2026-10-17T15:00:00.000Z', measures: '[]' })
    const report = backfillStandardRowsFromObservations(database)
    expect(report.indicator).toBe(1)
    expect(report.event).toBe(1)
    expect(report.source).toBe(1)
    expect(report.written).toBe(3)
    const rows = standardRows(database)
    expect(rows.map((row) => row.metric_key)).toEqual(['US.CPI.NSA.YOY', 'US.UNMAPPED_INDICATOR.NONE.LEVEL', 'evt.petroleum-inventories'])
    // 事件型身份到分钟：period 用时刻本身，不借用指标期间
    expect(rows.find((row) => row.metric_key === 'evt.petroleum-inventories')?.period_key).toBe('2026-10-16T15:00')
    expect(rows.find((row) => row.metric_key === 'US.UNMAPPED_INDICATOR.NONE.LEVEL')?.identity_kind).toBe('source')
  })

  it('跑两遍完全一致：按身份 upsert，不新增第二行', () => {
    const database = openDatabase()
    observe(database, { metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10', displayName: 'cpi yoy', scheduledAt: '2026-10-15T12:30:00.000Z' })
    observe(database, { metricKey: 'central-bank-activity', periodKey: '2026-10-16T15:00',
      displayName: 'Petroleum inventories', scheduledAt: '2026-10-16T15:00:00.000Z', measures: '[]' })
    const first = backfillStandardRowsFromObservations(database)
    const afterFirst = standardRows(database)
    const second = backfillStandardRowsFromObservations(database)
    // 第二遍：内容没变，一笔都不写（`written` 0、`skippedUnchanged` 2）。其余口径必须与第一遍完全一致。
    expect({ ...second, written: 0, skippedUnchanged: 0 }).toEqual({ ...first, written: 0, skippedUnchanged: 0 })
    expect(second.skippedUnchanged).toBe(2)
    expect(afterFirst).toHaveLength(2)
    expect(standardRows(database)).toEqual(afterFirst)
    // 工作清单也要幂等：`unmapped` 主键带 `detected_at`，重放时不许用新时间戳再记一遍。
    expect(database.prepare('select count(*) as c from mi_calendar_unmapped').get()).toEqual({ c: 0 })
  })

  it('算不出身份的发布不吞：记 unmapped 并带原因', () => {
    const database = openDatabase()
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, event_kind, scheduled_date,
       scheduled_at, consensus_json, provider_previous_json, provider_actual_json, importance,
       measure_keys_json, last_seen_at)
      values ('broken', 'narwhal', null, 'broken row', 'USA', 'economic-indicator', '2026-10-15', '2026-10-15T12:30:00.000Z',
        null, null, null, 'high', '[]', '2026-11-14T00:00:00.000Z')`).run()
    const report = backfillStandardRowsFromObservations(database)
    expect(report.unmapped).toEqual({ 'bad-identity': 1, 'unknown-measure': 0, 'period-unresolved': 0 })
    expect(standardRows(database)).toHaveLength(0)
    // 再跑一次不新增第二条工作清单行（同一发布、同一原因只记一次）
    backfillStandardRowsFromObservations(database)
    expect(database.prepare('select count(*) as c from mi_calendar_unmapped').get()).toEqual({ c: 1 })
  })
})

describe('旧源重放：只补历史，不覆盖新源', () => {
  /** 旧源的身份来自 `indicator_id` 那张表，区间由发布时刻倒推；这里用一条真实映射（CPI 年率）。 */
  const OLD_CPI_INDICATOR = '1001'

  function openOldDatabase(): DatabaseSync {
    const database = new DatabaseSync(':memory:')
    database.exec(`create table mi_macro_calendar_market_event_observations (
      source_event_id text not null, provider_id text not null, market_fact_key text,
      display_name text not null, country_code text, indicator_id text, event_kind text not null,
      scheduled_date text not null, scheduled_at text not null,
      consensus_json text, provider_previous_json text, provider_actual_json text,
      importance text not null, measure_keys_json text, last_seen_at text)`)
    return database
  }

  it('解出身份且带值的旧行 → 指标行，来源记在 `0xrouter` 上（界面显示「未标来源」）', () => {
    const mapped = Object.entries(zeroXRouterIndicatorIdentities)
      .find(([, entry]) => entry.periodRule === 'month' && entry.metricKey.endsWith('.YOY'))!
    const database = openOldDatabase()
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values ('["77",1]', '0xrouter', null, 'CPI yoy (Sep)', 'USA', ?, 'economic-indicator',
        '2026-10-15', '2026-10-15T12:30:00.000Z', null, null, '3.5', 'high', null, '2026-11-14T00:00:00.000Z')`)
      .run(mapped[0])
    const report = backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    expect(report.indicator).toBe(1)
    const row = database.prepare('select metric_key, source_provider_id from mi_calendar_events').get() as Record<string, unknown>
    expect(row.metric_key).toBe(mapped[1].metricKey)
    expect(row.source_provider_id).toBe('0xrouter')
  })

  it('来源同权：别的来源已经写过同一身份，旧源照样写（后到的非空值覆盖）', () => {
    const mapped = Object.entries(zeroXRouterIndicatorIdentities)
      .find(([, entry]) => entry.periodRule === 'month' && entry.metricKey.endsWith('.YOY'))!
    const database = openOldDatabase()
    ensureCalendarStandardTables(database)
    // 新源先写一行同身份（值 9.9），旧源只补历史、不许盖掉它。
    upsertCalendarStandardRow(database, {
      countryCode: 'USA', metricKey: mapped[1].metricKey, periodKey: '2026-09', scheduledDate: '2026-10-15',
      timePrecision: 'date', valuesJson: JSON.stringify({ actual: '9.9' }), sourceProviderId: 'narwhal',
      sourceEventId: 'narwhal-1', parserVersion: 'v1', observedAt: '2026-11-14T00:00:00.000Z',
      firstSeenAt: '2026-11-14T00:00:00.000Z'
    })
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values ('["78",1]', '0xrouter', null, 'CPI yoy(Sep)', 'USA', ?, 'economic-indicator',
        '2026-10-15', '2026-10-15T12:30:00.000Z', null, null, '3.5', 'high', null, '2026-11-14T00:00:00.000Z')`)
      .run(mapped[0])
    const report = backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    // 旧口径是「新源写过的不覆盖」，那是来源优先级；用户定的是同权——谁拿到非空值谁写。
    expect(report.skippedExisting).toBe(0)
    expect(report.written).toBe(1)
    const [row] = database.prepare('select values_json, source_provider_id from mi_calendar_events').all() as
      { values_json: string; source_provider_id: string }[]
    expect(row!.source_provider_id).toBe('0xrouter')
    // 逐字段合并：旧值里剩下的字段不会被抹掉。
    expect(JSON.parse(row!.values_json)).toEqual({ actual: '9.9' })
  })

  /** 期次在写入时就归一（用户 2026-11-17 定；Chief 落在观测→标准行这一层）。 */
  it('期次从标题解：消费信贷那条真期次是 2026-09，不是发布月 2026-11', () => {
    const database = openOldDatabase()
    ensureCalendarStandardTables(database)
    const mapped = Object.entries(zeroXRouterIndicatorIdentities)
      .find(([, entry]) => entry.periodRule === 'month' && entry.metricKey.endsWith('.YOY'))!
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values ('["214522",78543]', '0xrouter', null,
        'Changes in consumer credit (billions of dollars)(Sep)', 'USA', ?, 'economic-indicator',
        '2026-11-06', '2026-11-06T13:30:00.000Z', null, null, '27.84', 'high', null, '2026-11-14T00:00:00.000Z')`)
      .run(mapped[0])
    backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    const row = database.prepare('select country_code, period_key from mi_calendar_events').get() as
      { country_code: string; period_key: string }
    expect(row.period_key).toBe('2026-09')
    // 国家码同一处归一到 alpha-2：身份串与写库后的列不会是两种写法。
    expect(row.country_code).toBe('US')
  })

  /**
   * 同一类错的第二条支路：**算不出标准码**的行（源内身份）在旧代码里拿发布时刻当期次
   * （`2026-11-16T13:30`）。真库实测：写入端归一之后新行里仍有 136 行是这个形状，
   * 因为那些行走的是这一档。期次归一只改一半，等于没改。
   */
  it('源内身份行也按期次规则走：标题有 (Sep) 就用 2026-09，不用发布时刻', () => {
    const database = openOldDatabase()
    ensureCalendarStandardTables(database)
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values ('["999999",1]', '0xrouter', null, 'Unmapped survey (Sep)', 'USA', '999999', 'economic-indicator',
        '2026-11-06', '2026-11-06T13:30:00.000Z', null, null, '2.0', 'high', null, '2026-11-14T00:00:00.000Z')`).run()
    backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    const row = database.prepare('select metric_key, period_key, identity_kind from mi_calendar_events').get() as
      { metric_key: string; period_key: string; identity_kind: string }
    expect(row.identity_kind).toBe('source')
    expect(row.period_key).toBe('2026-09')
  })

  it('源给了期次就用源的：越窗也不许拿窗口覆盖（窗口只服务「只有发布时刻」的序列）', () => {
    const database = openOldDatabase()
    ensureCalendarStandardTables(database)
    const mapped = Object.entries(zeroXRouterIndicatorIdentities)
      .find(([, entry]) => entry.periodRule === 'current_month')!
    const observe = (sourceEventId: string, date: string, title: string) => database.prepare(`insert into
      mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values (?, '0xrouter', null, ?, 'USA', ?, 'economic-indicator',
        ?, ?, null, null, '1.0', 'high', null, '2026-11-16T00:00:00.000Z')`)
      .run(sourceEventId, title, mapped[0], date, `${date}T13:30:00.000Z`)
    // 窗口（15..17 日）之外的 12-01，源标题明确写 (Dec)——窗口说「上月终值」也没有用：源期次是事实。
    observe('a', '2026-11-16', 'CB consumer confidence (Nov)')
    observe('b', '2026-11-17', 'CB consumer confidence (Nov)')
    observe('c', '2026-11-18', 'CB consumer confidence (Nov)')
    observe('late', '2026-12-01', 'CB consumer confidence (Dec)')
    const report = backfillStandardRowsFromObservations(database,
      { providerId: '0xrouter', observedAt: '2026-12-02T00:00:00.000Z' })
    const late = database.prepare("select period_key from mi_calendar_events where source_event_id = 'late'")
      .get() as { period_key: string }
    expect(late.period_key).toBe('2026-12')
    // 规则对这条推成 2026-11（头 7 天＝上月终值），源写 12 月 → **不一致**，计一次并上屏；
    // 但行照落（源期次是事实），不是「推不出来」、也不进未映射。
    expect(report.periodRuleConflicts).toBe(1)
    expect(report.periodRuleConflictIdentities).toContain(mapped[1].metricKey)
  })

  it('越窗发布 → 期次缺、fail-closed：不写 unknown 空壳行，落未映射 period-unresolved', () => {
    const database = openOldDatabase()
    ensureCalendarStandardTables(database)
    const mapped = Object.entries(zeroXRouterIndicatorIdentities)
      .find(([, entry]) => entry.periodRule === 'month' && entry.metricKey.endsWith('.YOY'))!
    // 先造一条 17 日发布的观测，让这条序列的窗口从历史发布日现算成 17 日附近。
    const observe = (sourceEventId: string, scheduledDate: string) => database.prepare(`insert into
      mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values (?, '0xrouter', null, 'Some index', 'USA', ?, 'economic-indicator',
        ?, ?, null, null, '1.0', 'high', null, '2026-11-16T00:00:00.000Z')`)
      .run(sourceEventId, mapped[0], scheduledDate, `${scheduledDate}T13:30:00.000Z`)
    observe('["900",1]', '2026-11-17')   // 窗口内 → 按声明规则（上一月）落表
    observe('["900",3]', '2026-11-17')   // 同窗口样本（窗口按分位算，至少要 3 个）
    observe('["900",4]', '2026-11-18')
    observe('["900",2]', '2026-11-28')   // 越窗、不在头 7 天 → 期次缺
    const report = backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    /**
     * **fail-closed**（用户 2026-11-19）：期次算不出来时不写 `unknown:` 空壳行——写进去每轮采集
     * 都会被启动规范化再清一次，读者也会看到「有这一期却不知道是哪一期」。
     * 现在「算不出来」的判据是**越窗**（PRD R38 §3.1），不是「标题没写期次」：源没写就按声明的
     * 规则反推，那条 17 日的照常落表。
     */
    expect(report.indicator).toBe(3)
    expect(report.unmapped['period-unresolved']).toBe(1)
    // 两条 17 日的发布落成同一行（同期 + 同首次排期）；18 日那条与它同码同期、同值——
    // **2026-12-09 起**按「同码同期只许一行」停靠成 duplicate，不再插第二行。
    expect(database.prepare('select count(*) as c from mi_calendar_events').get()).toEqual({ c: 1 })
    const unmapped = database.prepare(`select reason from mi_calendar_unmapped where source_key = '["900",2]'`)
      .all() as Array<{ reason: string }>
    expect(unmapped.map((row) => row.reason)).toEqual(['period-unresolved'])
  })

  it('周度码没有标题期次 → 用发布日推的周六，不再写 unknown 空壳行', () => {
    const mapped = Object.entries(zeroXRouterIndicatorIdentities)
      .find(([, entry]) => entry.periodRule === 'week_end')!
    const database = openDatabase()
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values ('["77-week",1]', '0xrouter', null, 'Baker Hughes oil rigs', 'USA', ?, 'economic-indicator',
        '2026-11-06', '2026-11-06T18:00:00.000Z', null, null, '455', 'high', null, '2026-11-14T00:00:00.000Z')`)
      .run(mapped[0])
    const report = backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    expect(report.indicator).toBe(1)
    expect(report.unmapped['period-unresolved']).toBe(0)
    const row = database.prepare('select period_key from mi_calendar_events').get() as { period_key: string }
    // 2026-11-06 是周四，`week_end` 取发布日之前最近的周六 = 2026-10-31。
    expect(row.period_key).toBe('2026-10-31')
    expect(row.period_key.startsWith('unknown:')).toBe(false)
  })
})

describe('重放用当前映射，不用观测行当年的口径', () => {
  it('已退役的 PCE 未季调码落到季调码上，绝不把旧码写回去', () => {
    const database = openDatabase()
    // 旧口径的观测行：身份里编码的是 NSA 码
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, event_kind, scheduled_date,
       scheduled_at, consensus_json, provider_previous_json, provider_actual_json, importance,
       measure_keys_json, last_seen_at)
      values ('retired-nsa', 'narwhal', ?, 'PCE price index', 'USA', 'economic-indicator', '2026-09-25',
        '2026-09-25T12:30:00.000Z', null, null, '3.5', 'high', '["x"]', '2026-11-14T00:00:00.000Z')`)
      .run(JSON.stringify(['narwhal', 'macro-calendar-narwhal-economic-data', 'zh',
        JSON.parse(narwhalSourceEventIdForIdentity({ countryCode: 'USA', metricKey: 'US.PCE.NSA.YOY', periodKey: '2026-09' }))]))
    const report = backfillStandardRowsFromObservations(database)
    expect(report.indicator).toBe(1)
    expect(report.unmapped).toEqual({ 'bad-identity': 0, 'unknown-measure': 0, 'period-unresolved': 0 })
    const rows = standardRows(database)
    expect(rows.map((row) => row.metric_key)).toEqual(['US.PCE.SA.YOY'])
    // 旧码一格都不许进表
    expect(rows.some((row) => row.metric_key === 'US.PCE.NSA.YOY')).toBe(false)
  })
})

describe('零值与空值的判据（用户口径 2026-11-15）', () => {
  it('无既有值时，已发布行的真实 0 必须落库（新增就业 0K 不能显示成未提供）', () => {
    const database = openDatabase()
    observe(database, { metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-10', displayName: 'nonfarm payrolls',
      scheduledAt: '2026-11-06T13:30:00.000Z', actual: '0' })
    backfillStandardRowsFromObservations(database)
    const row = database.prepare('select values_json, value_state from mi_calendar_events').get() as
      { values_json: string; value_state: string }
    expect(JSON.parse(row.values_json)).toEqual({ actual: '0' })
    expect(row.value_state).toBe('present')
  })

  it('空串当作没有值：不写、也不把已有值清空', () => {
    const database = openDatabase()
    observe(database, { metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-10', displayName: 'nonfarm payrolls',
      scheduledAt: '2026-11-06T13:30:00.000Z', actual: '165' })
    backfillStandardRowsFromObservations(database)
    observe(database, { metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-10', displayName: 'nonfarm payrolls',
      scheduledAt: '2026-11-06T13:30:00.000Z', actual: '', lastSeenAt: '2026-11-15T00:00:00.000Z' })
    backfillStandardRowsFromObservations(database)
    const row = database.prepare('select values_json from mi_calendar_events').get() as { values_json: string }
    expect(JSON.parse(row.values_json)).toEqual({ actual: '165' })
  })
})

describe('状态门只作用于 actual（架构师 2026-11-15 复核）', () => {
  // 走真正带 `status` 的写入路径：观测表没有状态列，回填行本身分不出「未发布」，
  // 所以这三条断在 `dualWriteMeasureRows` 上——状态门就在那里。
  const writeRow = (database: DatabaseSync, input: Readonly<{ actual?: string; previous?: string; consensus?: string; status: 'scheduled' | 'published' }>) => {
    ensureCalendarStandardTables(database)
    dualWriteMeasureRows(database, { providerId: 'narwhal', parserVersion: 'v1',
      observedAt: '2026-11-15T00:00:00.000Z', rows: [{
        countryCode: 'USA', metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-11',
        scheduledDate: '2026-12-04', sourceEventId: 'probe-row', status: input.status,
        ...(input.actual === undefined ? {} : { actual: input.actual }),
        ...(input.previous === undefined ? {} : { previous: input.previous }),
        ...(input.consensus === undefined ? {} : { consensus: input.consensus })
      }] })
  }
  const read = (database: DatabaseSync) => JSON.parse(String(
    (database.prepare('select values_json from mi_calendar_events').get() as { values_json: string }).values_json)) as Record<string, string>

  it('scheduled + consensus = 0.0 → 必须落库（预期 0.0% 几乎只出现在未发布行）', () => {
    const database = new DatabaseSync(':memory:')
    writeRow(database, { consensus: '0.0', status: 'scheduled' })
    expect(read(database)).toEqual({ consensus: '0.0' })
  })

  it('scheduled + previous = 0 → 必须落库（上一期新增就业 0K 发布前就是已知真值）', () => {
    const database = new DatabaseSync(':memory:')
    writeRow(database, { previous: '0', status: 'scheduled' })
    expect(read(database)).toEqual({ previous: '0' })
  })

  it('scheduled + actual = 0 → 不许落库（这一行还没有实际值，0 是占位）', () => {
    const database = new DatabaseSync(':memory:')
    writeRow(database, { actual: '0', status: 'scheduled' })
    expect(read(database)).toEqual({})
  })

  it('published + actual = 0 → 必须落库（真 0 是合法值）', () => {
    const database = new DatabaseSync(':memory:')
    writeRow(database, { actual: '0', status: 'published' })
    expect(read(database)).toEqual({ actual: '0' })
  })
})

/**
 * N2：**旧源（0xrouter）也接同一套解析**（方案 §6 第二笔）。
 *
 * 以前只有 narwhal 接：旧源回放出来的行 `numeric_json` 是「有展示串却没有数值」→ `unparsed`，
 * 于是同一张表里一半有数、一半没数，跨源比较永远只有一边可用。
 */
describe('旧源接入数值列（N2）', () => {
  function openOldDatabase(): DatabaseSync {
    const database = new DatabaseSync(':memory:')
    database.exec(`create table mi_macro_calendar_market_event_observations (
      source_event_id text not null, provider_id text not null, market_fact_key text,
      display_name text not null, country_code text, indicator_id text, event_kind text not null,
      scheduled_date text not null, scheduled_at text not null,
      consensus_json text, provider_previous_json text, provider_actual_json text,
      importance text not null, measure_keys_json text, last_seen_at text)`)
    return database
  }

  const cpiYoy = () => Object.entries(zeroXRouterIndicatorIdentities)
    .find(([, entry]) => entry.periodRule === 'month' && entry.metricKey.endsWith('.YOY'))!

  function observeOld(database: DatabaseSync, input: Readonly<{ actual: string; previous?: string }>): void {
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values ('["78",1]', '0xrouter', null, 'CPI yoy (Sep)', 'USA', ?, 'economic-indicator',
        '2026-10-15', '2026-10-15T12:30:00.000Z', null, ?, ?, 'high', null, '2026-11-14T00:00:00.000Z')`)
      .run(cpiYoy()[0],
        input.previous === undefined ? null : JSON.stringify({ displayValue: input.previous }),
        JSON.stringify({ displayValue: input.actual }))
  }

  const stored = (database: DatabaseSync) => JSON.parse(String(
    (database.prepare('select numeric_json from mi_calendar_events').get() as { numeric_json: string }).numeric_json))

  it('旧源的展示串在适配器里解析成数值列；「3.5」没有百分号也按年率的量纲落 percent', () => {
    const database = openOldDatabase()
    observeOld(database, { actual: '3.5', previous: '3.4' })
    const report = backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    expect(report.numericUnparsed).toBe(0)
    expect(stored(database)).toMatchObject({
      state: 'available', unit: 'percent', values: { actual: 3.5, previous: 3.4 }, decimals: { actual: 1, previous: 1 }
    })
    // 展示串一个字节不动（分工：展示读展示串、计算只读数值列）。
    expect(JSON.parse(String((database.prepare('select values_json from mi_calendar_events').get() as
      { values_json: string }).values_json))).toEqual({ actual: '3.5', previous: '3.4' })
  })

  it('解析不出的展示串：落 unparsed、按轮计数，绝不写 0，也不在写入口里现算', () => {
    const database = openOldDatabase()
    observeOld(database, { actual: '--' })
    const report = backfillStandardRowsFromObservations(database, { providerId: '0xrouter' })
    expect(report.numericUnparsed).toBe(1)
    expect(stored(database)).toMatchObject({ state: 'unparsed' })
    expect(stored(database).values).toBeUndefined()
  })
})

/**
 * **事件行的期次在写的时候就按事件当天算**（Chief 2026-11-24 批 #85）。
 *
 * 真库实测：0xrouter 的中文名讲话/事件（没有 `indicator_id`、名字也不在英文事件码表里）走
 * `source` 分支，期次写成 `unknown:<源内 id>`；而启动规范化按 `event_type` 把同一行解成事件当天。
 * 两侧规则不一致 → 主键不同 → **每轮回填新建一行、下次启动再并掉**（每轮约 388 行）。
 *
 * 收在写入侧（不是收在规范化）：写的时候就用与规范化同一条规则——事件行期次＝活动当天。
 */
describe('事件行按事件当天写期次（#85）', () => {
  function observeEvent(database: DatabaseSync, over: Readonly<{
    sourceEventId: string; displayName: string; eventKind: string; scheduledAt: string }>): void {
    database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, consensus_json, provider_previous_json, provider_actual_json,
       importance, measure_keys_json, last_seen_at)
      values (?, '0xrouter', null, ?, 'AR', null, ?, ?, ?, null, null, null, 'medium', '[]', ?)`)
      .run(over.sourceEventId, over.displayName, over.eventKind, over.scheduledAt.slice(0, 10),
        over.scheduledAt, over.scheduledAt)
  }
  const periods = (database: DatabaseSync) => database.prepare(
    'select metric_key, period_key from mi_calendar_events order by metric_key').all() as
    { metric_key: string; period_key: string }[]

  it('中文名讲话（无 indicator_id、市场身份解不出）→ 期次是活动当天，再跑一遍不新增', () => {
    const database = openDatabase()
    ensureCalendarStandardTables(database)
    observeEvent(database, { sourceEventId: '["45125",78986]', displayName: '欧洲央行管委斯图纳拉斯发表讲话',
      eventKind: 'central-bank-activity', scheduledAt: '2026-11-23T18:10:00.000Z' })
    backfillStandardRowsFromObservations(database, { providerId: '0xrouter', observedAt: '2026-11-23T21:32:48.000Z' })
    // 改前是 `unknown:["45125",78986]`——与规范化解出来的 `2026-11-23` 相差一期，于是每轮两行。
    expect(periods(database)).toEqual([{ metric_key: '["45125",78986]', period_key: '2026-11-23' }])
    const second = backfillStandardRowsFromObservations(database,
      { providerId: '0xrouter', observedAt: '2026-11-24T03:00:00.000Z' })
    // 第二遍**内容没变就不写**（2026-12-14）：`written` 归 0 是收敛，行数仍是一行。
    expect(second.written).toBe(0)
    expect(second.skippedUnchanged).toBe(1)
    expect(periods(database)).toHaveLength(1)
  })

  it('不是事件类型的行不受影响：仍然按未解析记 `unknown:`（不越界）', () => {
    const database = openDatabase()
    ensureCalendarStandardTables(database)
    // `economic-indicator` 但身份解不出：期次仍然不知道，不许拿发布日期顶。
    observeEvent(database, { sourceEventId: '["45126",78987]', displayName: '某个没有映射的指标',
      eventKind: 'economic-indicator', scheduledAt: '2026-11-23T18:10:00.000Z' })
    backfillStandardRowsFromObservations(database, { providerId: '0xrouter', observedAt: '2026-11-23T21:32:48.000Z' })
    expect(periods(database)).toEqual([{ metric_key: '["45126",78987]', period_key: 'unknown:["45126",78987]' }])
  })

describe('写库失败的报错原文（诊断）', () => {
  it('日志里带第一条错误原文，超过 200 字符截断，换行压成一行', () => {
    const logged: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const recorded: unknown[] = []
    const long = 'UNIQUE constraint failed: mi_calendar_events.country_code, mi_calendar_events.metric_key\n'
      + 'x'.repeat(400)
    reportWriteFailure(
      { recordAttempt: (input: unknown) => { recorded.push(input) } } as never,
      (_level, event, fields) => { logged.push({ event, fields }) },
      '0xrouter',
      { failed: 103, firstErrorCode: 'standard-write-failed', firstErrorMessage: long },
      '2026-11-29T02:09:00.000Z'
    )
    expect(logged).toHaveLength(1)
    expect(logged[0]!.event).toBe('macro-calendar.standard.write-failed')
    const message = String(logged[0]!.fields?.firstErrorMessage ?? '')
    expect(message).toContain('UNIQUE constraint failed')
    expect(message.length).toBeLessThanOrEqual(200)
    expect(message).not.toContain('\n')
  })
})

describe('按水位线收窄回填（Chief 2026-11-29）', () => {
  /** 两条观测：一条旧、一条新；水位线只该把新的那条转进标准表。 */
  const seed = (database: DatabaseSync): void => {
    database.exec(`create table if not exists mi_macro_calendar_market_event_observations (
      source_event_id text not null, provider_id text not null, market_fact_key text,
      display_name text not null, country_code text, indicator_id text, event_kind text not null,
      scheduled_date text not null, scheduled_at text not null, consensus_json text,
      provider_previous_json text, provider_actual_json text, importance text not null,
      measure_keys_json text, last_seen_at text)`)
    const insert = database.prepare(`insert into mi_macro_calendar_market_event_observations
      (source_event_id, provider_id, market_fact_key, display_name, country_code, indicator_id, event_kind,
       scheduled_date, scheduled_at, provider_actual_json, importance, measure_keys_json, last_seen_at)
      values (?, '0xrouter', ?, ?, 'US', ?, 'economic-indicator', ?, ?, ?, 'high', '[]', ?)`)
    insert.run('old-1', JSON.stringify(['x', 'old-1']), 'old one', '4013', '2026-11-05', '2026-11-05T13:30:00.000Z',
      JSON.stringify({ displayValue: '1' }), '2026-11-01T00:00:00.000Z')
    insert.run('new-1', JSON.stringify(['x', 'new-1']), 'new one', '4001', '2026-11-06', '2026-11-06T13:30:00.000Z',
      JSON.stringify({ displayValue: '2' }), '2026-11-03T00:00:00.000Z')
  }

  it('只转水位线之后的那几条：旧观测不进这批', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    seed(database)
    const report = backfillStandardRowsFromObservations(database,
      { providerId: '0xrouter', write: true, sinceLastSeenAt: '2026-11-02T00:00:00.000Z' })
    expect(report.written).toBe(1)
    const rows = database.prepare('select metric_key from mi_calendar_events').all() as Array<{ metric_key: string }>
    expect(rows).toHaveLength(1)
  })

  it('水位线已经是最新：一条都不写（这不是「没有数据」，是「没有新的」）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    seed(database)
    const report = backfillStandardRowsFromObservations(database,
      { providerId: '0xrouter', write: true, sinceLastSeenAt: '2026-11-03T00:00:00.000Z' })
    expect(report.written).toBe(0)
  })

  it('水位线读口就是观测表里这一家源的最新观测时刻', () => {
    const database = new DatabaseSync(':memory:')
    seed(database)
    expect(readObservationWatermark(database, '0xrouter')).toBe('2026-11-03T00:00:00.000Z')
    expect(readObservationWatermark(database, 'narwhal')).toBeUndefined()
  })
})
})
