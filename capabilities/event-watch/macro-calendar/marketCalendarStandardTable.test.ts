import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import {
  calendarValueStateMismatches, countOrphanSourceIds, ensureCalendarStandardTables, findCalendarStandardRowBySource,
  pruneOrphanSourceIds, recordCalendarSourceId, recordCalendarUnmapped, upsertCalendarStandardRow, type CalendarStandardRow
} from './marketCalendarStandardTable'

const base: CalendarStandardRow = {
  countryCode: 'USA', metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-10',
  scheduledDate: '2026-11-06', scheduledAt: '2026-11-06T13:30:00.000Z', timePrecision: 'minute',
  valuesJson: JSON.stringify({ actual: '165', previous: '29' }), sourceProviderId: 'narwhal',
  sourceEventId: 'r-1', parserVersion: 'v1', observedAt: '2026-11-06T13:31:00.000Z',
  firstSeenAt: '2026-11-06T13:31:00.000Z', firstPublishedActual: '165', firstPublishedPrevious: '29'
}

const rows = (database: DatabaseSync) =>
  database.prepare('select * from mi_calendar_events').all() as Record<string, unknown>[]

describe('标准日历表', () => {
  it('国家码写入端归一到 alpha-2：`USA` 落成 `US`，台账同一份口径', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, { ...base, countryCode: 'USA' })
    upsertCalendarStandardRow(database, { ...base, metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10',
      countryCode: 'US' })
    const stored = database.prepare('select distinct country_code from mi_calendar_events').all() as
      { country_code: string }[]
    // 守卫：标准表里只许出现两字母大写的 alpha-2；写 `USA` 也不会留下第二种写法。
    expect(stored.map((row) => row.country_code)).toEqual(['US'])
    expect(stored.every((row) => /^[A-Z]{2}$/.test(row.country_code))).toBe(true)
  })


  it('**旧数据不许盖新数据**：按数据自身的观测时刻比，不按写入时刻', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 官方 11-16 写进去的值（它自己的观测时刻也是 11-16）。
    upsertCalendarStandardRow(database, { ...base, valuesJson: JSON.stringify({ actual: '170' }),
      sourceProviderId: 'macro-calendar-bls', observedAt: '2026-11-16T09:00:00.000Z',
      dataObservedAt: '2026-11-16T08:55:00.000Z' })
    // 0xrouter 那批是 **11-12 的数据、今天才写入**：它的数据时刻更旧，不许覆盖。
    upsertCalendarStandardRow(database, { ...base, valuesJson: JSON.stringify({ actual: '160' }),
      sourceProviderId: '0xrouter', observedAt: '2026-11-16T10:00:00.000Z',
      dataObservedAt: '2026-11-12T21:41:00.000Z' })
    const row = rows(database)[0]!
    expect(JSON.parse(String(row['values_json']))).toEqual({ actual: '170' })
    // 数据时刻也没被更旧的那个倒退。
    expect(row['data_observed_at']).toBe('2026-11-16T08:55:00.000Z')
  })

  it('官方那格是空的：0xrouter 的旧值可以填进去（没有值才允许旧数据补）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 官方只给了 previous/consensus，`actual` 缺席。
    upsertCalendarStandardRow(database, { ...base, valuesJson: JSON.stringify({ previous: '29' }),
      sourceProviderId: 'macro-calendar-bls', observedAt: '2026-11-16T09:00:00.000Z',
      dataObservedAt: '2026-11-16T08:55:00.000Z' })
    upsertCalendarStandardRow(database, { ...base, valuesJson: JSON.stringify({ actual: '160' }),
      sourceProviderId: '0xrouter', observedAt: '2026-11-16T10:00:00.000Z',
      dataObservedAt: '2026-11-12T21:41:00.000Z' })
    expect(JSON.parse(String(rows(database)[0]!['values_json']))).toEqual({ previous: '29', actual: '160' })
  })

  it('一身份一行：同身份再写是覆盖，不是新增', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    upsertCalendarStandardRow(database, { ...base, observedAt: '2026-11-13T09:00:00.000Z' })
    expect(rows(database)).toHaveLength(1)
  })

  it('值逐字段合并：后到的源只带 previous 时，不抹掉已有的 actual', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    // 0xrouter 恢复之后就会这么写：官方/别的源已经给了 actual，它这一批只带 previous。
    upsertCalendarStandardRow(database, { ...base,
      valuesJson: JSON.stringify({ previous: '60' }), sourceProviderId: '0xrouter',
      sourceEventId: 'r-other-source', observedAt: '2026-11-14T09:00:00.000Z' })
    const [row] = rows(database)
    // 整块替换会把 actual 抹成没有（实测复现过）；缺的字段必须保留。
    expect(JSON.parse(String(row!.values_json))).toEqual({ actual: '165', previous: '60' })
  })

  it('修订覆盖值，但首发布值冻结（非农 29 不会被 60 冲掉）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    // 来源修订：previous 从 29 变 60，observed_at 也更新。
    upsertCalendarStandardRow(database, { ...base,
      valuesJson: JSON.stringify({ actual: '165', previous: '60' }),
      observedAt: '2026-11-13T09:00:00.000Z',
      firstPublishedActual: '165', firstPublishedPrevious: '60' })
    const [row] = rows(database)
    expect(JSON.parse(String(row!.values_json)).previous).toBe('60')  // 值跟着修订走
    expect(row!.first_published_previous).toBe('29')                  // 首发布值冻结
    expect(row!.first_published_actual).toBe('165')
    expect(row!.first_seen_at).toBe(base.firstSeenAt)                 // 首见时间也不动
    expect(row!.observed_at).toBe('2026-11-13T09:00:00.000Z')         // 观测时间跟着走
  })

  it('空值不覆盖有值：先落了值的行，再被一条值空的行认领，值不许被抹成 {}', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    // 后写的是「还没有值」的那一版（同身份、同源 id）：值区清空是事实，但不能抹掉已有的值。
    upsertCalendarStandardRow(database, { ...base, valuesJson: '{}', observedAt: '2026-11-13T09:00:00.000Z' })
    const [row] = rows(database)
    expect(JSON.parse(String(row!.values_json)).actual).toBe('165')
  })

  it('没映射上的行进 unmapped、不进日历，且重复记录幂等', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const entry = { providerId: 'narwhal', sourceKey: 'r-2', detectedAt: '2026-11-13T09:00:00.000Z',
      rawJson: '{"name":"unknown"}', reason: 'unknown-measure' as const }
    recordCalendarUnmapped(database, entry)
    recordCalendarUnmapped(database, entry)
    expect((database.prepare('select count(*) c from mi_calendar_unmapped').get() as { c: number }).c).toBe(1)
    expect(rows(database)).toHaveLength(0)
  })
})

describe('视图只回答「哪些行是发布」：不去重、不折叠', () => {
  const viewRows = (database: DatabaseSync) =>
    database.prepare('select scheduled_date, values_json from mi_calendar_releases order by scheduled_date').all() as
      { scheduled_date: string; values_json: string }[]
  const write = (database: DatabaseSync, over: Partial<CalendarStandardRow>) =>
    upsertCalendarStandardRow(database, { ...base, ...over })

  it('同一期三条（一有值两空）全部保留：源重发三次是事实，不在这里藏', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, { scheduledDate: '2026-11-04', valuesJson: '{"actual":"165"}', valueState: 'present' })
    write(database, { scheduledDate: '2026-11-05', valuesJson: '{}', valueState: 'missing' })
    write(database, { scheduledDate: '2026-11-06', valuesJson: '{}', valueState: 'missing' })
    expect(viewRows(database)).toHaveLength(3)
  })

  it('两次真实发布（都带值）都留，未来发布也留', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, { scheduledDate: '2026-11-14', valuesJson: '{"actual":"51.0"}', valueState: 'present' })
    write(database, { scheduledDate: '2026-11-28', valuesJson: '{"actual":"53.2"}', valueState: 'present' })
    write(database, { scheduledDate: '2026-12-15', valuesJson: '{}', valueState: 'missing' })
    expect(viewRows(database)).toHaveLength(3)
  })

  it('视图行数 = 基表 release 行数（估算不在视图里）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, { scheduledDate: '2026-11-04', valuesJson: '{"actual":"1"}', valueState: 'present' })
    write(database, { scheduledDate: '2026-11-05', valuesJson: '{}', valueState: 'missing' })
    write(database, { scheduledDate: '2026-11-06', valuesJson: '{}', valueState: 'missing', rowKind: 'estimate' })
    const releaseRows = (database.prepare("select count(*) n from mi_calendar_events where row_kind = 'release'")
      .get() as { n: number }).n
    expect(viewRows(database)).toHaveLength(releaseRows)
  })
})

describe('一次发布一行：四次判红口径', () => {
  const write = (database: DatabaseSync, over: Partial<CalendarStandardRow>) =>
    upsertCalendarStandardRow(database, { ...base, ...over })

  it('同一期间两次真实发布（初值 11-06 / 终值 11-20）→ 两行', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, { sourceEventId: 'r-prelim', scheduledAt: '2026-11-06T15:00:00.000Z' })
    write(database, { sourceEventId: 'r-final', scheduledDate: '2026-11-20', scheduledAt: '2026-11-20T15:00:00.000Z' })
    expect(rows(database)).toHaveLength(2)
  })

  it('同一发布修订 → 仍一行，且其次发布时刻不变', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, {})
    write(database, { valuesJson: JSON.stringify({ actual: '165', previous: '60' }),
      observedAt: '2026-11-13T09:00:00.000Z' })
    const [row] = rows(database)
    expect(rows(database)).toHaveLength(1)
    expect(row!.first_scheduled_date).toBe(base.scheduledDate)
  })

  it('源改期（同源同 source_event_id）→ 仍一行，显示时刻跟着变', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, {})
    const found = findCalendarStandardRowBySource(database, { sourceProviderId: 'narwhal', sourceEventId: 'r-1' })!
    write(database, { scheduledDate: '2026-11-07', scheduledAt: '2026-11-07T13:30:00.000Z', firstScheduledDate: found.firstScheduledDate })
    const [row] = rows(database)
    expect(rows(database)).toHaveLength(1)
    expect(row!.scheduled_date).toBe('2026-11-07')
    expect(row!.first_scheduled_date).toBe(base.scheduledDate)
  })
})

describe('日历只读视图', () => {
  it('视图只出 release，estimate 出不来；基表里两行都在', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, { ...base, sourceEventId: 'r-release' })
    upsertCalendarStandardRow(database, { ...base, sourceEventId: 'r-estimate', rowKind: 'estimate',
      metricKey: 'US.GDP_NOWCAST.SA.ANNUALIZED_QOQ', periodKey: '2026-Q4' })
    const view = database.prepare('select count(*) c from mi_calendar_releases').get() as { c: number }
    const all = rows(database)
    expect(view.c).toBe(1)
    expect(all).toHaveLength(2)
    expect(all.filter((row) => row.row_kind === 'estimate')).toHaveLength(1)
  })
})

describe('同一天两源合并：时刻取 minute 那一方', () => {
  it('官方只有日期后写，也不抹掉市场的 13:30', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 市场先写：有时刻
    upsertCalendarStandardRow(database, { ...base, sourceProviderId: 'narwhal', sourceEventId: 'm-1',
      scheduledAt: '2026-11-06T13:30:00.000Z', timePrecision: 'minute' })
    // 官方后写：同一天、只有日期、没有时刻
    upsertCalendarStandardRow(database, { ...base, sourceProviderId: 'bls', sourceEventId: 'o-1',
      scheduledAt: undefined, timePrecision: 'date' })
    const [row] = rows(database)
    expect(row!.scheduled_at).toBe('2026-11-06T13:30:00.000Z')  // 时刻没被抹掉
    expect(row!.time_precision).toBe('minute')                   // 精度不反向降级
  })
})

describe('台账零孤儿（可跑判据，不是一次性脚本）', () => {
  const record = (database: DatabaseSync, sourceEventId: string) => recordCalendarSourceId(database, {
    providerId: 'narwhal', sourceEventId, countryCode: base.countryCode, metricKey: base.metricKey,
    periodKey: base.periodKey, firstScheduledDate: base.scheduledDate, observedAt: '2026-11-10T13:31:00.000Z'
  })
  /** 真孤儿：`source_event_id` 查不到，身份（国家+码+期间+首发布日）也查不到。 */
  const recordGhost = (database: DatabaseSync) => recordCalendarSourceId(database, {
    providerId: 'narwhal', sourceEventId: 'ghost-event', countryCode: 'USA', metricKey: 'US.GHOST.SA.MOM',
    periodKey: '2099-01', firstScheduledDate: '2099-01-01', observedAt: '2026-11-10T13:31:00.000Z'
  })

  it('造一条指向不存在事件的台账行 → 能被查出来，清掉之后为 0，再清一次仍是 0（幂等）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    record(database, base.sourceEventId)      // 指向存在的行：不是孤儿
    recordGhost(database)                     // 指向不存在的事件、身份也不存在：孤儿
    expect(countOrphanSourceIds(database)).toBe(1)
    expect(pruneOrphanSourceIds(database)).toBe(1)
    expect(countOrphanSourceIds(database)).toBe(0)
    expect(pruneOrphanSourceIds(database)).toBe(0)
  })

  it('源重发覆盖了 source_event_id 时，按身份匹配的旧台账不算孤儿（只按 id 比会误删）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, { ...base, sourceEventId: 'newest-id' })
    record(database, 'older-id-same-identity')
    expect(countOrphanSourceIds(database)).toBe(0)
  })
})

describe('写入端守卫：值只能是展示串（2026-11-18）', () => {
  const baseRow = (valuesJson: string) => ({
    countryCode: 'US', metricKey: 'US.CONSUMER_PRICE.NONE.YOY', periodKey: '2026-09',
    scheduledDate: '2026-10-15', scheduledAt: '2026-10-15T12:30:00.000Z', timePrecision: 'minute' as const,
    valuesJson, sourceProviderId: 'narwhal', sourceEventId: 'e-1', parserVersion: 'v1',
    observedAt: '2026-10-15T12:31:00.000Z', firstSeenAt: '2026-10-15T12:31:00.000Z',
    identityKind: 'code' as const, status: 'published' as const
  })

  it('存的是「字符串化的 displayValue 对象」→ 解码成裸字符串再写（单处解释）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 用户 2026-11-18 定的口径：能解码就解码，**不再一律拒写**；读侧不另做第二套解释。
    expect(() => upsertCalendarStandardRow(database, baseRow('{"previous":"{\\"displayValue\\":\\"4.7%\\"}"}')))
      .not.toThrow()
    const row = database.prepare(`select values_json as v from mi_calendar_events limit 1`)
      .get() as { v: string }
    expect(JSON.parse(row.v)).toEqual({ previous: '4.7%' })
  })

  it('解不开的对象串仍然拒写（不原样入库）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // `{"x":1}` 不是 displayValue 形态：不猜、不解码，交给写入端断言拒掉。
    expect(() => upsertCalendarStandardRow(database, baseRow('{"previous":"{\\"x\\":1}"}')))
      .toThrow(/能解析成 JSON 对象/)
    // 形状对、内容坏（displayValue 不是字符串）：抛内部码，同样不写。
    expect(() => upsertCalendarStandardRow(database, baseRow('{"previous":"{\\"displayValue\\":123}"}')))
      .toThrow(/value-encoding-invalid/)
  })

  it('展示串照常写入', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    expect(() => upsertCalendarStandardRow(database, baseRow('{"previous":"4.7%"}')))
      .not.toThrow()
  })
})

/**
 * **同一排期内的重复发布：合并成一行**（方案 §7 第 8 条，Chief 2026-11-21 判）。
 *
 * 「较晚者赢」只覆盖**同一排期**（源把同一条又发了一次），不跨初值/终值两条排期——
 * 后者是既有契约（下一段 describe 已钉「不同排期 → 两行」）。
 */
describe('同一排期重复发布：字段级合并', () => {
  it('先写只有 previous、后写带 actual：一行，actual 不丢', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, { ...base, valuesJson: JSON.stringify({ previous: '46.7' }) })
    upsertCalendarStandardRow(database, { ...base, valuesJson: JSON.stringify({ previous: '46.7', actual: '51' }),
      observedAt: '2026-11-06T14:00:00.000Z', dataObservedAt: '2026-11-06T14:00:00.000Z' })
    const rows = database.prepare('select values_json, data_observed_at from mi_calendar_events').all() as
      Record<string, unknown>[]
    // 跳过整行写入（`INSERT OR IGNORE`）会留下「只有 previous」的那一版——这就是缺陷，不是优化。
    expect(rows).toHaveLength(1)
    expect(JSON.parse(String(rows[0]!.values_json))).toEqual({ previous: '46.7', actual: '51' })
    expect(rows[0]!.data_observed_at).toBe('2026-11-06T14:00:00.000Z')
  })
})

/**
 * **档随重写更新**（Chief 2026-11-24 定，R44 S1 的收口）。
 *
 * `importance_grade` 原来只出现在 insert 的列清单里，`do update` 里没有——于是「S1 之后没重启过」
 * 的老行（全表 `NULL`）被采集重写一百次也永远是未分级：日历显示「未分级」、提醒按
 * `importance-not-selected` 一律不推。重启一次就是全站静音。
 *
 * 口径：**每次重写都按当前表重判**（不 coalesce）。旧档是源给的、已被证明是错的，
 * 保留旧值等于把错档固化；判不出就写 `NULL`——那是「没有」，不是「低」。
 */
describe('档随重写更新（不回填、也不固化旧档）', () => {
  it('行已存在且档为空：同身份再写一次就把档补上（不是只写不更）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const row: CalendarStandardRow = { ...base, countryCode: 'US', metricKey: 'US.CPI.NSA.YOY',
      periodKey: '2026-10', scheduledDate: '2026-11-10', sourceProviderId: 'macro-calendar-bls',
      sourceEventId: 'US.CPI.RELEASE.2026-10' }
    upsertCalendarStandardRow(database, row)
    // 模拟 S1 之前写下的行：列是后加的，值为 NULL。
    database.exec('update mi_calendar_events set importance_grade = null')
    upsertCalendarStandardRow(database, row)
    const stored = database.prepare(`select importance_grade from mi_calendar_events
      where metric_key = 'US.CPI.NSA.YOY'`).get() as { importance_grade: string | null }
    expect(stored.importance_grade).toBe('high')
  })

  it('已有的档也会被按当前表重判（`low` 被重写成 `high`，不是只补空）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const row: CalendarStandardRow = { ...base, countryCode: 'US', metricKey: 'US.NONFARM.SA.CHANGE',
      periodKey: '2026-10', scheduledDate: '2026-11-06', sourceProviderId: 'macro-calendar-bls',
      sourceEventId: 'US.NONFARM_PAYROLLS.RELEASE.2026-10' }
    upsertCalendarStandardRow(database, row)
    database.exec("update mi_calendar_events set importance_grade = 'low'")
    upsertCalendarStandardRow(database, row)
    const stored = database.prepare(`select importance_grade from mi_calendar_events
      where metric_key = 'US.NONFARM.SA.CHANGE'`).get() as { importance_grade: string | null }
    expect(stored.importance_grade).toBe('high')
  })
})


/**
 * **没有时刻的发布不许伪装成有时刻**（Chief 2026-12-10 报的真库缺陷）。
 *
 * 起因：同一指标同一天出现 5 行，其中若干 `scheduled_at` 是空串。空串会一路活到库里——
 * 每个转手处只判 `=== null`，写入口也原样收；回填还因为 `''` 不以 `T00:00:00.000Z` 结尾
 * 把它算成 `minute`。图表拿到 `Date.parse('') = NaN`，键与计数也被空行污染。
 *
 * 判据：**只要不是「日期 + 时刻」的可解析串，就落 `null` + `time_precision='date'`**
 * （读者看到「时刻未公布」）；真时刻照写并规范成毫秒精度的 UTC 串；已有 13:30 的行
 * 收到空串时不许把时刻抹掉。
 */
describe('scheduled_at 只收真时刻', () => {
  const storedRow = (database: DatabaseSync): Record<string, unknown> => rows(database)[0]!
  const cases = ['', '   ', '2026-12-10', 'null', 'undefined', 'not-an-instant', '2026-12-10T'] as const

  it('空串/空白/纯日期/伪值一律落「时刻未公布」（null + date），不写空串', () => {
    for (const bad of cases) {
      const database = new DatabaseSync(':memory:')
      ensureCalendarStandardTables(database)
      upsertCalendarStandardRow(database, { ...base, scheduledAt: bad, timePrecision: 'minute' })
      const stored = storedRow(database)
      expect(stored['scheduled_at'], `不得把 ${JSON.stringify(bad)} 写进 scheduled_at`).toBeNull()
      expect(stored['time_precision'], `${JSON.stringify(bad)} 不该被当成有时刻`).toBe('date')
    }
  })

  it('真时刻照写，并规范成毫秒精度的 UTC 串', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 源偶尔给不带毫秒的写法：存进库的一律是规范形状，读侧不再各拼一套。
    upsertCalendarStandardRow(database, { ...base, scheduledAt: '2026-11-06T13:30:00Z' })
    const stored = storedRow(database)
    expect(stored['scheduled_at']).toBe('2026-11-06T13:30:00.000Z')
    expect(stored['time_precision']).toBe('minute')
  })

  it('已有的时刻不许被一次空串写入抹掉（coalesce 与 date 兜底同时成立）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    upsertCalendarStandardRow(database, { ...base, scheduledAt: '', timePrecision: 'minute',
      observedAt: '2026-11-13T09:00:00.000Z' })
    const stored = storedRow(database)
    expect(stored['scheduled_at']).toBe('2026-11-06T13:30:00.000Z')
    expect(stored['time_precision']).toBe('minute')
  })
})
