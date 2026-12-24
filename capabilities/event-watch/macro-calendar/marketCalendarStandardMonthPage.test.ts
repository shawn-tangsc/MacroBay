import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { isMarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import { createStandardMonthPageReader } from './marketCalendarStandardMonthPage'
import { eventKeyForIdentity } from './marketCalendarStandardEventAdapter'
import { ensureCalendarStandardTables, upsertCalendarStandardRow, type CalendarStandardRow }
  from './marketCalendarStandardTable'

const base: CalendarStandardRow = {
  countryCode: 'USA', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10',
  scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z', timePrecision: 'minute',
  status: 'published', valuesJson: '{"actual":"3.7"}', valueState: 'present', importance: 'high',
  sourceProviderId: 'macro-calendar-bls', sourceEventId: 'US.CPI.RELEASE.2026-M10',
  parserVersion: 'v1', observedAt: '2026-11-10T13:31:00.000Z', firstSeenAt: '2026-11-10T13:31:00.000Z'
}
const reader = (database: DatabaseSync) => createStandardMonthPageReader({
  database,
  resolveTitle: (row) => row.sourceLabel ?? 'T:'.concat(row.metricKey),
  sourceOf: () => 'Narwhal' as const
})
const seeded = (events: number): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  for (let index = 0; index < events; index += 1) {
    const day = String((index % 28) + 1).padStart(2, '0')
    upsertCalendarStandardRow(database, { ...base, metricKey: `US.TEST_${index}.SA.MOM`, periodKey: '2026-10',
      scheduledDate: `2026-11-${day}`, scheduledAt: `2026-11-${day}T13:30:00.000Z`,
      sourceEventId: `r-${index}` })
  }
  return database
}

describe('可选字段要能量出来：没有 feed id 的行', () => {
  it('正常行都带 feed id → 不报；来源认不出的行 → 计数 1，页面照出', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    const seen: number[] = []
    const healthy = createStandardMonthPageReader({ database, resolveTitle: () => 'T', sourceOf: () => 'Narwhal',
      onMissingSourceFeedId: (count) => seen.push(count) })
    const page = healthy.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' })
    expect(page.state).toBe('available')
    expect(seen).toEqual([])

    // 认不出的 provider：`sourceFeedId` 缺 → 报数，但**不改行为**（行照出）。
    upsertCalendarStandardRow(database, { ...base, metricKey: 'US.X.SA.MOM', sourceEventId: 'r-unknown',
      sourceProviderId: 'some-unknown-provider' })
    const page2 = healthy.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' })
    if (page2.state !== 'available') throw new Error('unavailable')
    expect(page2.events).toHaveLength(2)
    expect(seen).toEqual([1])
  })
})

describe('月查询接标准表：四件契约', () => {
  it('分页：一页最多 100 条，游标是 UUID，翻完总条数 = 各页之和', () => {
    const query = reader(seeded(150))
    const first = query.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' })
    expect(first.state).toBe('available')
    if (first.state !== 'available') return
    expect(first.events).toHaveLength(100)
    expect(first.nextCursor).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/)
    const second = query.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z',
      cursor: first.nextCursor! })
    if (second.state !== 'available') throw new Error('second page unavailable')
    expect(second.events).toHaveLength(50)
    expect(second.nextCursor).toBeUndefined()
    expect(first.events.length + second.events.length).toBe(150)
  })

  it('同一串分页共用第一次的整月快照：翻页途中插行不让后一页多出内容', () => {
    const database = seeded(150)
    const query = reader(database)
    const first = query.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' })
    if (first.state !== 'available') throw new Error('unavailable')
    // 翻页途中写入一条同样满足 asOf 的新行：若后一页重读整月，条数会变成 151。
    upsertCalendarStandardRow(database, { ...base, metricKey: 'US.LATE_INSERT.SA.MOM', periodKey: '2026-10',
      scheduledDate: '2026-11-28', scheduledAt: '2026-11-28T13:30:00.000Z',
      sourceEventId: 'r-late', observedAt: '2026-11-10T13:31:00.000Z' })
    const second = query.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z',
      cursor: first.nextCursor! })
    if (second.state !== 'available') throw new Error('second page unavailable')
    expect(second.events).toHaveLength(50)
    expect(first.events.length + second.events.length).toBe(150)
    expect([...first.events, ...second.events].some((event) => event.title.includes('LATE_INSERT'))).toBe(false)
  })

  it('sources 恰好三条、顺序对齐 kinds；某一类没有行是 success-empty，不是 success', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)   // 只有指标型
    const page = reader(database).queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' })
    if (page.state !== 'available') throw new Error('unavailable')
    expect(page.sources.map((source) => source.eventType))
      .toEqual(['economic-indicator', 'financial-event', 'central-bank-activity'])
    expect(page.sources.map((source) => source.status)).toEqual(['success', 'success-empty', 'success-empty'])
  })

  it('月内校验与非法游标：越界行不进页；乱造游标返回不可用（不是空页）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    upsertCalendarStandardRow(database, { ...base, metricKey: 'US.OTHER.SA.MOM', periodKey: '2026-11',
      scheduledDate: '2026-12-02', scheduledAt: '2026-12-02T13:30:00.000Z', sourceEventId: 'r-x' })
    const query = reader(database)
    const page = query.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' })
    if (page.state !== 'available') throw new Error('unavailable')
    expect(page.events).toHaveLength(1)
    expect(page.events[0]!.scheduledAt.startsWith('2026-11-')).toBe(true)
    expect(query.queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z',
      cursor: 'page-2' }).state).toBe('unavailable')
  })

  it('读失败 → unavailable（不许变成空页）；参数不合法 → input-invalid', () => {
    const database = new DatabaseSync(':memory:')   // 没建表：查询必然抛
    expect(reader(database).queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' }))
      .toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    expect(reader(database).queryMonth({ month: '11-2026' })).toEqual({ state: 'unavailable',
      failureCode: 'input-invalid' })
  })
})

describe('空月要说清「早于数据起点」', () => {
  it('页面带上库里最早一天的日期；一条数据都没有时是 null', () => {
    const database = seeded(0)
    const empty = reader(database).queryMonth({ month: '2026-10', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' }) as { dataStartDate?: string | null }
    expect(empty.dataStartDate).toBeNull()
    upsertCalendarStandardRow(database, { ...base, scheduledDate: '2026-11-12', firstScheduledDate: '2026-11-12' })
    upsertCalendarStandardRow(database, { ...base, metricKey: 'US.OTHER.SA.MOM', scheduledDate: '2026-11-05', firstScheduledDate: '2026-11-05' })
    const page = reader(database).queryMonth({ month: '2026-10', locale: 'zh', asOf: '2026-11-14T00:00:00.000Z' }) as { dataStartDate?: string | null }
    // 起点取最早那天，不取「这次查的月」——否则往前翻永远不算早于起点。
    expect(page.dataStartDate).toBe('2026-11-05')
  })
})

describe('按天标记接进月页（R47 §5.2）', () => {
  const asOf = '2026-11-14T00:00:00.000Z'
  const note = { day: '2026-11-26', closed: { exchange: 'XNYS' as const, dayType: 'full' },
    holiday: { scope: 'USA' as const, name: 'Thanksgiving Day', key: 'thanksgiving_day' } }
  const page = (dayNotes: Parameters<typeof createStandardMonthPageReader>[0]['dayNotes']) =>
    createStandardMonthPageReader({ database: seeded(1), resolveTitle: () => 'T', sourceOf: () => 'Narwhal',
      ...(dayNotes === undefined ? {} : { dayNotes }) }).queryMonth({ month: '2026-11', locale: 'zh', asOf })

  it('carries the markers and the three-state verdict without touching events', () => {
    const healthy = page(() => ({ state: 'available', notes: [note] }))
    if (healthy.state !== 'available') throw new Error('unavailable')
    expect(healthy.dayNotesState).toBe('available')
    expect(healthy.dayNotes).toEqual([note])
    // 标记不是事件行：事件数不变。
    expect(healthy.events).toHaveLength(1)
  })

  it('keeps "unreadable" and "source disabled" free of markers, and the page still readable', () => {
    for (const state of ['unavailable', 'disabled'] as const) {
      const result = page(() => ({ state, notes: [] }))
      if (result.state !== 'available') throw new Error('unavailable')
      expect(result.dayNotesState).toBe(state)
      expect(result.dayNotes).toBeUndefined()
      expect(result.events).toHaveLength(1)
    }
  })

  it('leaves both fields absent when the read path cannot supply them — no fake "today is open"', () => {
    const result = page(undefined)
    if (result.state !== 'available') throw new Error('unavailable')
    expect(result.dayNotesState).toBeUndefined()
    expect(result.dayNotes).toBeUndefined()
  })
})

describe('期权到期规模接进月页（R46 §6）', () => {
  const asOf = '2026-11-14T00:00:00.000Z'
  const expiryRow: CalendarStandardRow = {
    ...base, countryCode: 'GLB', metricKey: 'evt.options-expiry', periodKey: '2026-11-27',
    scheduledDate: '2026-11-27', scheduledAt: '2026-11-27T08:00:00.000Z', timePrecision: 'minute',
    status: 'scheduled', valuesJson: '{}', valueState: 'missing', importance: undefined,
    sourceProviderId: 'deribit-options', sourceEventId: 'deribit:options-expiry:2026-11-27',
    parserVersion: 'deribit-expiry-rule-v1'
  }
  const entry = { day: '2026-11-27', state: 'available' as const, snapshotAt: asOf,
    btc: { notionalUsd: 6_000_000, callShare: 0.4, putShare: 0.6 },
    eth: { notionalUsd: 500_000, callShare: 0.2, putShare: 0.8 }, totalNotionalUsd: 6_500_000 }

  const query = (rows: readonly CalendarStandardRow[], optionsExpiry?: (days: readonly string[]) => readonly typeof entry[]) => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    for (const row of rows) upsertCalendarStandardRow(database, row)
    const asked: string[][] = []
    const page = createStandardMonthPageReader({
      database, resolveTitle: (row) => row.sourceLabel ?? 'T:'.concat(row.metricKey), sourceOf: () => 'Narwhal' as const,
      ...(optionsExpiry === undefined ? {} : {
        optionsExpiry: (days) => { asked.push([...days]); return optionsExpiry(days) }
      })
    }).queryMonth({ month: '2026-11', locale: 'zh', asOf })
    return { page, asked, database }
  }

  it('asks only about the expiry days it found, and carries the numbers', () => {
    const { page, asked } = query([expiryRow], () => [entry])
    if (page.state !== 'available') throw new Error('unavailable')
    expect(asked).toEqual([['2026-11-27']])
    expect(page.optionsExpiry).toEqual([entry])
    // 事件行照旧在：数字与事件是两条链。
    expect(page.events.map((row) => row.eventNameKey)).toContain('evt.options-expiry')
  })

  it('leaves the field absent when this month has no expiry event, and does not invent entries', () => {
    const { page, asked } = query([base], () => [entry])
    if (page.state !== 'available') throw new Error('unavailable')
    expect(asked).toEqual([])
    expect(page.optionsExpiry).toBeUndefined()
  })
})

/**
 * 渲染口那条读口按观测重建页：到期这一族只落标准表，所以 `events` 里没有它。组合层要用
 * 「整月里属于这一族的事件」把它并回来——**不能拿月页的事件列表去挑**：月页按 100 条分页，
 * 密月里这一族根本不在第一页（真库 2026-11：整月 1163 行，到期那行排在第 1074 位）。
 */
describe('期权到期这一族：整月读齐，不看分页（2026-11-27 真机）', () => {
  const asOf = '2026-11-26T06:00:00.000Z'
  const expiryRow: CalendarStandardRow = {
    ...base, countryCode: 'GLB', metricKey: 'evt.options-expiry', periodKey: '2026-11-27',
    scheduledDate: '2026-11-27', scheduledAt: '2026-11-27T08:00:00.000Z', timePrecision: 'minute',
    status: 'scheduled', valuesJson: '{}', valueState: 'missing', importance: 'high',
    sourceProviderId: 'deribit-options', sourceEventId: 'deribit:options-expiry:2026-11-27',
    observedAt: '2026-11-26T00:27:42.685Z', firstSeenAt: '2026-11-26T00:27:42.685Z',
    parserVersion: 'deribit-expiry-rule-v1'
  }
  /** 150 行普通发布（占满第一页还多）+ 一行到期：到期那行按日期排在第 151 位。 */
  const dense = (): DatabaseSync => {
    const database = seeded(150)
    upsertCalendarStandardRow(database, expiryRow)
    return database
  }

  it('finds the expiry event even though it is not on the first page', () => {
    const reading = reader(dense())
    const first = reading.queryMonth({ month: '2026-11', locale: 'zh', asOf })
    if (first.state !== 'available') throw new Error('unavailable')
    // 月页第一页里确实没有它——这正是「在月页 events 上挑」会漏掉的原因。
    expect(first.events).toHaveLength(100)
    expect(first.events.some((event) => event.eventNameKey === 'evt.options-expiry')).toBe(false)
    const family = reading.queryOptionsExpiryEvents({ month: '2026-11', locale: 'zh', asOf })
    expect(family).toHaveLength(1)
    expect(family.map((event) => event.scheduledAt)).toEqual(['2026-11-27T08:00:00.000Z'])
    expect(family.map((event) => event.sourceFeedId)).toEqual(['deribit-options'])
    // 逐页读到的那一份里确实没有它——否则这条用例证明不了「不能靠月页挑」。
    expect(first.events.some((event) => event.eventKey === family[0]!.eventKey)).toBe(false)
  })

  it('returns only that family, and nothing later than the snapshot it is asked for', () => {
    const reading = reader(dense())
    expect(reading.queryOptionsExpiryEvents({ month: '2026-11', locale: 'zh', asOf })).toHaveLength(1)
    // 别的指标不是这一族：一条都不许混进来。
    expect(reading.queryOptionsExpiryEvents({ month: '2026-11', locale: 'zh', asOf })
      .every((event) => event.eventNameKey === 'evt.options-expiry')).toBe(true)
    // 快照早于这一行的观测时刻 → 不许把「还没看到的」当已看到。
    expect(reading.queryOptionsExpiryEvents({ month: '2026-11', locale: 'zh', asOf: '2026-11-26T00:00:00.000Z' })).toEqual([])
    // 别的月份没有这一族。
    expect(reading.queryOptionsExpiryEvents({ month: '2026-12', locale: 'zh', asOf })).toEqual([])
    // 形状不合法的入参不读库：给它空数组，不是「这个月没有到期」的结论。
    expect(reading.queryOptionsExpiryEvents({ month: '2026-13', locale: 'zh', asOf })).toEqual([])
  })
})

/**
 * **晚于请求快照才被观测到的行不许进页**（2026-11-30 真机）。
 *
 * 出口契约写着 `sourceObservedAt <= query.asOf`（`asOfVisibility`），而月页原来只按月切行：
 * 采集器每分钟都写，于是「请求那一秒之后才被观测到」的行混进页里，`isMarketCalendarPage`
 * 判整页非法 → 回落旧源 → 月格没有结构日左缘、卡片「暂时读不到」。
 * 真库复现：同一个 asOf 早于最新写入时，11 月有 81 行晚于 asOf。
 */
describe('出口契约：晚于 asOf 才被观测到的行不许进页', () => {
  const row = (metricKey: string, sourceEventId: string, observedAt: string) => ({ ...base, metricKey, sourceEventId,
    observedAt, firstSeenAt: observedAt })

  it('请求快照早于最后一次写入 → 那一行被排掉，整页仍合法', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, row('US.BEFORE.SA.MOM', 'r-before', '2026-11-14T06:00:00.000Z'))
    upsertCalendarStandardRow(database, row('US.AFTER.SA.MOM', 'r-after', '2026-11-14T09:00:00.000Z'))
    const query = { month: '2026-11', locale: 'zh' as const, asOf: '2026-11-14T08:00:00.000Z' }
    const page = reader(database).queryMonth(query)
    expect(page.state).toBe('available')
    // 整页过出口校验：这一条以前不满足，整月因此被判非法、回落旧源。
    expect(isMarketCalendarPage(page, query)).toBe(true)
    expect(page.state === 'available' ? page.events.map((event) => event.title) : []).toHaveLength(1)
  })

  it('观测时刻正好等于快照的行仍然进页（边界不能过紧）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, row('US.EXACT.SA.MOM', 'r-exact', '2026-11-14T08:00:00.000Z'))
    const query = { month: '2026-11', locale: 'zh' as const, asOf: '2026-11-14T08:00:00.000Z' }
    const page = reader(database).queryMonth(query)
    expect(page.state).toBe('available')
    expect(page.state === 'available' ? page.events : []).toHaveLength(1)
    expect(isMarketCalendarPage(page, query)).toBe(true)
  })
})

/**
 * **读者自己填的数必须从月页读得回来**（用户 2026-12-01「市场预期我编辑了不能改」）。
 *
 * 真机复现：覆盖文件里已经有 `US|US.ISM_MANUFACTURING_PRICES.SA.LEVEL|2026-11 → 75.2`，
 * 而详情行的「市场预期」还是源值 750.0。写入口一直是对的——缺的是读这一侧：月页改读标准表后，
 * 没人把覆盖层贴回去，于是「保存了也没变」。
 */
describe('读者自己填的数：月页要把覆盖层贴回去', () => {
  const withOverride = (override: { consensus?: { displayValue: string } } | undefined) => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, { ...base,
      metricKey: 'US.ISM_MANUFACTURING_PRICES.SA.LEVEL', sourceEventId: 'ism-1',
      valuesJson: '{"consensus":"750.0","previous":"75.2"}' })
    return createStandardMonthPageReader({
      database,
      resolveTitle: () => 'ISM 制造业物价',
      sourceOf: () => '0xRouter' as const,
      ...(override === undefined ? {} : {
        readManualValue: () => ({ ...override, updatedAt: '2026-12-01T10:00:32.223Z' })
      })
    })
  }

  it('覆盖值替换源值，并在 valueSources 里标成人工', () => {
    const page = withOverride({ consensus: { displayValue: '75.2' } })
      .queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-12-01T18:00:00.000Z' })
    if (page.state !== 'available') throw new Error('unavailable')
    const event = page.events.find((row) => row.consensus !== null)!
    expect(event.consensus?.displayValue).toBe('75.2')
    // 行尾那颗「· 人工」靠它：读者要知道这个数是自己填的，不是来源公布的。
    expect(event.valueSources?.consensus).toBe('manual')
  })

  it('没有覆盖时照旧是源值，不标人工', () => {
    const page = withOverride(undefined)
      .queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-12-01T18:00:00.000Z' })
    if (page.state !== 'available') throw new Error('unavailable')
    const event = page.events.find((row) => row.consensus !== null)!
    expect(event.consensus?.displayValue).toBe('750.0')
    expect(event.valueSources).toBeUndefined()
  })
})

/**
 * **读者改过的发布时刻必须从月页读得回来**（用户 2026-12-10「这个发布时间要支持修改」）。
 *
 * 真机形态：12-09 的「议息会议」是日期型行（`scheduled_at` 空），详情里没有时刻可改；
 * 就算把时刻存进覆盖文件，月格、当日列表与播报读的都是标准表这一侧，**以前一次都没把覆盖层贴回来**。
 * 这里钉住三件事：时刻换掉、精度从 `date` 变 `minute`、行上标成「读者改过」。
 */
describe('读者改过的发布时刻：月页要把覆盖层贴回来', () => {
  const sessionRow: CalendarStandardRow = { ...base,
    metricKey: 'US.FOMC.2026-12-09', periodKey: '2026-12-09', scheduledDate: '2026-12-09',
    firstScheduledDate: '2026-12-09',
    scheduledAt: undefined, timePrecision: 'date', status: 'scheduled', valuesJson: '{}', valueState: 'missing',
    sourceProviderId: 'macro-calendar-narwhal-central-bank-activities', sourceEventId: 'fomc-session',
    observedAt: '2026-12-01T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z' }

  const query = { month: '2026-12', locale: 'zh' as const, asOf: '2026-12-02T00:00:00.000Z' }
  /**
   * 覆盖层的键**只能从读出来的那一行拿**：`eventKey` 由行身份派生，测试里手算一份就等于
   * 把「写入口与读入口是不是同一个键」这件事假设掉了——那条正是要钉的东西。
   */
  const build = (override: { scheduledAt: string; scheduledDate: string } | undefined) => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, sessionRow)
    const plain = createStandardMonthPageReader({ database, resolveTitle: () => '议息会议', sourceOf: () => 'Narwhal' as const })
    const before = plain.queryMonth(query)
    if (before.state !== 'available') throw new Error('unavailable')
    const eventKey = before.events.find((candidate) => candidate.title === '议息会议')!.eventKey
    /** 读口拿去问覆盖层的那个键——它必须正是读者在详情里按下的那条事件的 `eventKey`。 */
    const asked: string[] = []
    return {
      eventKey,
      asked,
      monthPage: createStandardMonthPageReader({
        database, resolveTitle: () => '议息会议', sourceOf: () => 'Narwhal' as const,
        ...(override === undefined ? {} : { readManualReleaseTime: (key) => { asked.push(key); return key === eventKey ? override : undefined } })
      })
    }
  }

  it('改过之后：按新时刻显示、精度变 minute、标成读者改过，整页仍合法', () => {
    const { monthPage, eventKey, asked } = build({ scheduledAt: '2026-12-10T03:00:00.000Z', scheduledDate: '2026-12-10' })
    expect(eventKey).toMatch(/^[a-f0-9]{8}-/)
    const page = monthPage.queryMonth(query)
    if (page.state !== 'available') throw new Error('unavailable')
    const event = page.events.find((candidate) => candidate.title === '议息会议')!
    expect(event.scheduledAt).toBe('2026-12-10T03:00:00.000Z')
    // 写入口存的是页面事件的 `eventKey`，读入口问的必须也是它——两处不是同一个键就等于没存。
    expect(asked).toContain(eventKey)
    // 日期型行没有时刻可播：改出时刻之后它才**算有时刻的事件**（当日排序、播报排档都靠这个精度）。
    expect(event.timePrecision).toBe('minute')
    expect(event.releaseTimeSource).toBe('user-edited')
    // 白名单漏了新字段就会整页判非法 → 回落旧源（2026-11-30 那类事故）。
    expect(isMarketCalendarPage(page, query)).toBe(true)
  })

  it('没改过：仍是日期型、不标读者改过（标记只属于读者自己给的那一次）', () => {
    const { monthPage } = build(undefined)
    const page = monthPage.queryMonth(query)
    if (page.state !== 'available') throw new Error('unavailable')
    const event = page.events.find((candidate) => candidate.title === '议息会议')!
    expect(event.timePrecision).toBe('date')
    expect(event.releaseTimeSource).toBeUndefined()
  })
})

/**
 * **按事件键反查**（2026-12-13 真机）：读者手里只有 UUID，而标准表没有这一列——UUID 是身份四段
 * 派生出来的。用例里这个 UUID 不是编的：它是 2026-12-13 真机日志
 * `MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED {eventKey:"d28e7739-…", reason:"event-unresolved"}`
 * 里那一个，对应真库的 `US | US.CORE_CPI.NSA.YOY | 2026-11 | 2026-12-10`。
 */
describe('按事件键反查（只有 UUID 的调用方）', () => {
  const realUuid = 'd28e7739-bd56-45b8-9e87-3fcba5903141'
  const asOf = '2026-12-13T02:00:00.000Z'
  const seededReal = (): DatabaseSync => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-11',
      firstScheduledDate: '2026-12-10', scheduledDate: '2026-12-10', timePrecision: 'date',
      status: 'published', valuesJson: '{"actual":"2.88810"}', valueState: 'present', importance: 'high',
      sourceProviderId: 'macro-calendar-bls', sourceEventId: 'US.CORE_CPI.RELEASE.2026-M11',
      parserVersion: 'official-standard-rows-v1',
      observedAt: '2026-12-12T18:13:02.649Z', firstSeenAt: '2026-11-15T21:18:26.907Z'
    })
    return database
  }

  it('真库那个 UUID → 反查成同一条事件，值与月读逐字一致；查不到就是 undefined', () => {
    const query = reader(seededReal())
    const event = query.queryEventByKey({ eventKey: realUuid, locale: 'zh', asOf })
    expect(event?.eventKey).toBe(realUuid)
    expect(event?.eventNameKey).toBe('US.CORE_CPI.NSA.YOY')
    expect(event?.periodKey).toBe('2026-11')
    // 与月读**同一条事件、同一份值**：两条读路各拼一份就会出现「点了用另一个数生成」。
    const page = query.queryMonth({ month: '2026-12', locale: 'zh', asOf })
    if (page.state !== 'available') throw new Error('unavailable')
    const same = page.events.find((candidate) => candidate.eventKey === realUuid)
    expect(same?.providerActual?.displayValue).toBe(event?.providerActual?.displayValue)
    expect(event?.providerActual?.displayValue).not.toBeUndefined()
    // 不在标准表里就是「没有这条」，不拿相似行顶。
    expect(query.queryEventByKey({ eventKey: '00000000-0000-4000-8000-000000000000', locale: 'zh', asOf }))
      .toBeUndefined()
  })

  it('asOf 早于这一行被观测到的时刻：这一刻还不该存在，反查为空', () => {
    const query = reader(seededReal())
    expect(query.queryEventByKey({ eventKey: realUuid, locale: 'zh', asOf: '2026-12-12T18:00:00.000Z' }))
      .toBeUndefined()
  })
})
