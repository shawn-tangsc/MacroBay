import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { dualWriteMeasureRows } from './marketCalendarStandardDualWrite'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { narwhalSourceEventIdForIdentity } from './marketCalendarMetricIdentity'
import { mergedReasonOf } from './marketCalendarUnmappedGrouping'

const key = (metricKey: string, periodKey = '2026-10') =>
  JSON.stringify(['narwhal', 'macro-calendar-narwhal-economic-data', 'zh',
    JSON.parse(narwhalSourceEventIdForIdentity({ countryCode: 'USA', metricKey, periodKey }))])
const draft = (metricKey: string) => ({ marketFactKey: key(metricKey), kind: 'economic-indicator',
  displayName: 'CPI', countryCode: 'US', scheduledAt: '2026-11-10T13:30:00.000Z', scheduledDate: '2026-11-10',
  providerActual: { displayValue: '3.7' }, providerPrevious: { displayValue: '3.4' } })

const batch = (drafts: readonly object[]) => ({ providerId: 'narwhal', parserVersion: 'v1',
  observedAt: '2026-11-10T13:31:00.000Z', drafts: drafts as never })

describe('源内身份不参与跨源合并', () => {
  it('同一国家/期间/发布日：源内身份行与另一个源的标准码行各成一行，谁也不吞谁', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const base = { countryCode: 'USA', periodKey: '2026-10', scheduledDate: '2026-11-18',
      scheduledAt: '2026-11-18T10:30:00.000Z', kind: 'event' as const }
    dualWriteMeasureRows(database, { providerId: 'narwhal', parserVersion: 'v1',
      observedAt: '2026-11-18T10:31:00.000Z',
      rows: [{ ...base, metricKey: 'r-local-id', sourceEventId: 'r-local-id',
        identityKind: 'source' as const, sourceLabel: 'Something new', seriesId: 'usa-nowhere' }] as never })
    dualWriteMeasureRows(database, { providerId: 'official', parserVersion: 'v1',
      observedAt: '2026-11-18T10:31:00.000Z',
      rows: [{ ...base, metricKey: 'US.ADP.SA.CHANGE', sourceEventId: 'official-1',
        identityKind: 'code' as const, status: 'published' as const }] as never })
    const rows = database.prepare('select identity_kind, metric_key from mi_calendar_events order by identity_kind')
      .all() as { identity_kind: string; metric_key: string }[]
    // 没有共同身份就不能合并：源内身份行按源内 id 独立存在，标准码行按标准码独立存在。
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.identity_kind)).toEqual(['code', 'source'])
  })
})

describe('源内身份 → 标准码：原地转正，不新增行', () => {
  const row = (over: Record<string, unknown>) => ({
    countryCode: 'USA', metricKey: 'r-1', periodKey: '2026-10', scheduledDate: '2026-11-05',
    scheduledAt: '2026-11-05T13:30:00.000Z', sourceEventId: 'r-1', kind: 'indicator' as const,
    identityKind: 'source' as const, status: 'published' as const, ...over
  })
  const write = (database: DatabaseSync, rows: object[]) => dualWriteMeasureRows(database, {
    providerId: 'narwhal', parserVersion: 'v1', observedAt: '2026-11-05T13:31:00.000Z', rows: rows as never
  })

  it('补上映射后同一行改成标准码：一行，不是两行', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, [row({})])
    write(database, [row({ metricKey: 'US.ADP.SA.CHANGE', identityKind: 'code' as const })])
    const rows = database.prepare('select metric_key, identity_kind from mi_calendar_events').all() as
      { metric_key: string; identity_kind: string }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.metric_key).toBe('US.ADP.SA.CHANGE')
    expect(rows[0]!.identity_kind).toBe('code')
  })

  /**
   * **正身已经在那一行上**（Chief 2026-11-28，真库复现）：同一身份已经有 code 行时，
   * 盲转正会撞唯一索引 → 整行作废、值也丢，而且每个采集周期再撞一次（五天 222 次）。
   * 撞身份时不转正、也不抛：让 upsert 照标准码合并进那一行；只剩源身份的那条**不就地删**。
   */
  it('目标身份已有 code 行：不转正、不抛，值合并进那一行', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 正身：已有一条 code 行（另一个源内 id），带值。
    write(database, [row({ metricKey: 'US.ADP.SA.CHANGE', identityKind: 'code' as const,
      sourceEventId: 'code-1', actual: '3.7' })])
    // 同一场发布先以源内身份落了另一行。
    write(database, [row({ metricKey: 'r-local', sourceEventId: 'src-1', actual: '3.6' })])
    // 映射补上了：这一条源内身份要转正，可目标身份已被 code 行占着。
    const counts = write(database, [row({ metricKey: 'US.ADP.SA.CHANGE', identityKind: 'code' as const,
      sourceEventId: 'src-1', actual: '3.6' })])
    expect(counts.failed).toBe(0)
    expect(counts.firstErrorCode).toBeUndefined()
    const rows = database.prepare('select metric_key, identity_kind, values_json from mi_calendar_events order by identity_kind')
      .all() as Array<{ metric_key: string; identity_kind: string; values_json: string }>
    // 不新增重复行：一行 code（拿到值）、一行仍是源内身份（不就地删）。
    expect(rows).toHaveLength(2)
    const codeRow = rows.find((entry) => entry.identity_kind === 'code')!
    expect(JSON.parse(codeRow.values_json).actual).toBe('3.6')
    expect(rows.some((entry) => entry.metric_key === 'r-local')).toBe(true)
  })

  /**
   * 同一个源内 id 撑着好几条源身份行（历史残留）：盲 UPDATE 会把这几个**一起**推到同一身份，
   * 撞的是它们彼此——这一步不看有没有 code 行也要挡（副本实测最后就剩这一行在撞）。
   */
  it('同一源内 id 有多条源身份行：不批量转正，值仍合并进正身', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, [row({ metricKey: 'r-local', sourceEventId: 'dup-1', actual: '3.6' })])
    write(database, [row({ metricKey: 'US.ADP.SA.CHANGE', sourceEventId: 'dup-1' })])
    const counts = write(database, [row({ metricKey: 'US.ADP.SA.CHANGE', identityKind: 'code' as const,
      sourceEventId: 'dup-1', actual: '3.8' })])
    expect(counts.failed).toBe(0)
    const codeRows = database.prepare(`select values_json from mi_calendar_events
      where metric_key = 'US.ADP.SA.CHANGE'`).all() as Array<{ values_json: string }>
    // 只有一条正身，而且拿到了这次的值。
    expect(codeRows).toHaveLength(1)
    expect(JSON.parse(codeRows[0]!.values_json).actual).toBe('3.8')
  })

  it('源内身份的行照常写进表（不被当成未知码退回工作清单），并带上源原文名', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const counts = write(database, [row({ kind: 'event' as const, sourceLabel: 'Securities transactions' })])
    expect(counts.written).toBe(1)
    expect(counts.unmapped['unknown-measure']).toBe(0)
    const stored = database.prepare(`select metric_key, identity_kind, source_label from mi_calendar_events`)
      .get() as { metric_key: string; identity_kind: string; source_label: string }
    // 没有名字列的话，日历只能拿一个 uuid 当标题——源原文名必须随行存。
    expect(stored.source_label).toBe('Securities transactions')
    expect(stored.identity_kind).toBe('source')
  })

  it('闭集是硬的：闭集外的状态写不进表（fail-closed，不靠调用方自觉）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, [row({ status: 'published' as const })])
    const counts = write(database, [row({ metricKey: 'r-2', sourceEventId: 'r-2', scheduledDate: '2026-11-06',
      status: 'weird' as never })])
    // 认不出就不许入库：归一成 unknown 是**构造器**的活，写入端只挡，不猜。
    expect(counts.failed).toBe(1)
    const rows = database.prepare('select status from mi_calendar_events').all() as { status: string }[]
    expect(rows.map((entry) => entry.status)).toEqual(['published'])
  })
})

describe('同身份同日两份发布（夹具，不靠真实数据）', () => {
  it('一份带值一份空：合并后行有值、映射表留两个 id、计数为 1', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const common = { countryCode: 'USA', metricKey: 'US.NONFARM.SA.CHANGE', periodKey: '2026-10',
      scheduledDate: '2026-11-06', scheduledAt: '2026-11-06T13:30:00.000Z', kind: 'indicator' as const,
      identityKind: 'code' as const, status: 'published' as const }
    const write = (rows: object[]) => dualWriteMeasureRows(database, { providerId: 'narwhal',
      parserVersion: 'v1', observedAt: '2026-11-06T13:31:00.000Z', rows: rows as never })
    write([{ ...common, sourceEventId: 'empty-shell', actual: undefined }])
    const counts = write([{ ...common, sourceEventId: 'with-values', actual: '165', previous: '60' }])
    const row = database.prepare(`select values_json, value_state from mi_calendar_events
      where metric_key = 'US.NONFARM.SA.CHANGE' and period_key = '2026-10'`).get() as
      { values_json: string; value_state: string }
    const ids = database.prepare('select source_event_id from mi_calendar_event_source_ids order by source_event_id')
      .all() as { source_event_id: string }[]
    expect(JSON.parse(row.values_json).actual).toBe('165')   // 空值不覆盖有值
    expect(row.value_state).toBe('present')
    expect(ids.map((entry) => entry.source_event_id)).toEqual(['empty-shell', 'with-values'])
    expect(counts.mergedSameDay).toBe(1)
  })
})

/**
 * **同一 (国家, 码, 期次) 只许一行**（用户 2026-12-09 拍板，Chief 定「先做数据正确」）。
 *
 * 真库形态：10 月 CPI 早已在 11-10 发布，源 12 月换了一个 `source_event_id` 又发一遍、排期改成 12-10，
 * 主键（含 first_scheduled_date）于是多插一行——同一天出现两条同名。
 */
describe('同码同期闸门', () => {
  const seed = (database: DatabaseSync, over: Readonly<Record<string, unknown>> = {}) => {
    ensureCalendarStandardTables(database)
    return dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1',
      observedAt: '2026-11-10T13:31:00.000Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-10',
        scheduledAt: '2026-11-10T13:30:00.000Z', sourceEventId: 'oct-1', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'published' as const, actual: '0.4%', ...over
      }] as never })
  }
  const rows = (database: DatabaseSync) => database.prepare(`select metric_key, period_key, scheduled_date,
      first_scheduled_date, values_json from mi_calendar_events where metric_key = 'US.CPI.SA.MOM' order by first_scheduled_date`).all() as
    Array<Record<string, unknown>>

  it('① 同码同期已有（已发布）行 + 源换 id 重发：仍只有一行，并停靠成 duplicate', () => {
    const database = new DatabaseSync(':memory:')
    seed(database)
    // 换 id、排期改成 12-10、值相同——这正是真库 12-10 那一行的形状。
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1', observedAt: '2026-11-30T03:13:42.478Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-12-10',
        scheduledAt: '2026-12-10T13:30:00.000Z', sourceEventId: 'dec-reissue-1', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'unknown' as const, actual: '0.4%'
      }] as never })
    expect(rows(database)).toHaveLength(1)
    expect(rows(database)[0]).toMatchObject({ scheduled_date: '2026-11-10', first_scheduled_date: '2026-11-10' })
    // **不许静默丢**：停靠进未映射，原因必须是 duplicate（不是 no-standard-row）
    const parked = database.prepare(`select reason, raw_json from mi_calendar_unmapped where source_key = 'dec-reissue-1'`)
      .all() as Array<{ reason: string; raw_json: string }>
    expect(parked.map((row) => row.reason)).toEqual(['duplicate'])
    expect(JSON.parse(parked[0]!.raw_json)).toMatchObject({ metricKey: 'US.CPI.SA.MOM', duplicateOf: '2026-11-10' })
    database.close()
  })

  it('② 真改期（这一期还没有值）：显示日期更新，不新增行', () => {
    const database = new DatabaseSync(':memory:')
    seed(database, { sourceEventId: 'oct-pending', status: 'scheduled' as const, actual: undefined })
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1', observedAt: '2026-11-20T00:00:00.000Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-20',
        scheduledAt: '2026-11-20T13:30:00.000Z', sourceEventId: 'oct-moved', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'scheduled' as const, actual: '0.3%'
      }] as never })
    expect(rows(database)).toHaveLength(1)
    expect(rows(database)[0]).toMatchObject({ scheduled_date: '2026-11-20', first_scheduled_date: '2026-11-10' })
    database.close()
  })

  /**
   * **跨来源同值也算重复**（2026-12-10 真库第二条真因）。
   *
   * `US.CPI.SA.MOM / 2026-10` 的两行不是同一个来源：BLS 那行早已发布 0.4%，0xrouter 拿了个新 id
   * 又报一遍 0.4%。同一来源那条查询看不见别家的行，于是闸门对它完全失效——这一条钉住：
   * 别家已发布、值一致 → 停靠 duplicate，不插第二行。
   */
  it('⑥ 别家已发布同一期、值一致：跨来源也判重复，停靠而不插行', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    dualWriteMeasureRows(database, { providerId: 'macro-calendar-bls', parserVersion: 'v1',
      observedAt: '2026-11-30T00:00:00.000Z', rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-10',
        scheduledAt: '2026-11-10T13:30:00.000Z', sourceEventId: 'US.CPI.RELEASE.2026-M10',
        kind: 'indicator' as const, identityKind: 'code' as const, status: 'published' as const,
        actual: '0.4%', previous: '0.4%'
      }] as never })
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'backfill-from-observations-v1',
      observedAt: '2026-12-10T13:06:52.606Z', rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-12-10',
        scheduledAt: '2026-12-10T13:30:00.000Z', sourceEventId: 'oct-late', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'scheduled' as const, actual: '0.4%', previous: '0.4%'
      }] as never })
    expect(rows(database)).toHaveLength(1)
    const parked = database.prepare(`select reason, raw_json from mi_calendar_unmapped where source_key = 'oct-late'`)
      .all() as Array<{ reason: string; raw_json: string }>
    expect(parked.map((row) => row.reason)).toEqual(['duplicate'])
    expect(JSON.parse(parked[0]!.raw_json)).toMatchObject({ metricKey: 'US.CPI.SA.MOM', duplicateOf: '2026-11-10' })
    database.close()
  })

  /**
   * 反过来：别家**还没发布**（没有值）时不许判重复——两源都还没出数，谁都不是谁的重复。
   * 同一 `(国家, 码, 期次, 首发布日)` 本来就是主键，两源写进来落在**同一行**（值取并集），
   * 没有任何东西被停靠。
   */
  /**
   * **没带值的跨来源写入不算重复**（2026-12-10 回归）：旧源回放一条没有可用展示值的行时，
   * 别家已经发布过的那一行不该把它停靠成 `duplicate`——它只是同一件事又被另一家看到，
   * 照旧写到同一行（来源同权）。红证：去掉 `carriesAnyValue` → 这一条红（`written` 0、落 duplicate）。
   */
  it('⑧ 别家已发布、但这一笔没带值：不停靠，照旧写（来源同权）', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    dualWriteMeasureRows(database, { providerId: 'narwhal', parserVersion: 'v1',
      observedAt: '2026-11-14T00:00:00.000Z', rows: [{
        countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-09', scheduledDate: '2026-10-15',
        sourceEventId: 'narwhal-1', kind: 'indicator' as const, identityKind: 'code' as const,
        status: 'published' as const, actual: '9.9'
      }] as never })
    const report = dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1',
      observedAt: '2026-11-14T00:00:00.000Z', rows: [{
        countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-09', scheduledDate: '2026-10-15',
        sourceEventId: 'oxr-replay-1', kind: 'indicator' as const, identityKind: 'code' as const,
        status: 'scheduled' as const
      }] as never })
    expect(report.written).toBe(1)
    expect(database.prepare('select count(*) n from mi_calendar_unmapped where reason = ?').get('duplicate'))
      .toMatchObject({ n: 0 })
    database.close()
  })

  it('⑦ 别家还没发布：不判重复、也不停靠，两源落在同一行', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    dualWriteMeasureRows(database, { providerId: 'narwhal', parserVersion: 'v1',
      observedAt: '2026-11-01T00:00:00.000Z', rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-10',
        scheduledAt: '2026-11-10T13:30:00.000Z', sourceEventId: 'narwhal-oct',
        kind: 'indicator' as const, identityKind: 'code' as const, status: 'scheduled' as const
      }] as never })
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1',
      observedAt: '2026-11-05T00:00:00.000Z', rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-10',
        scheduledAt: '2026-11-10T13:30:00.000Z', sourceEventId: 'oxr-oct',
        kind: 'indicator' as const, identityKind: 'code' as const, status: 'scheduled' as const
      }] as never })
    expect(rows(database)).toHaveLength(1)
    expect(database.prepare('select count(*) n from mi_calendar_unmapped where reason = ?').get('duplicate'))
      .toMatchObject({ n: 0 })
    database.close()
  })

  /**
   * 同一期的**第二次真实发布**（终值/修订，值不同）照常各成一行——既有设计。
   * 红证：把「值相同才判重复」放宽成「同期有行就判重复」→ 终值被吞掉，只剩一行。
   */
  it('④ 同期第二份发布值不同（终值/修订）：照常两行，不许当重复吞掉', () => {
    const database = new DatabaseSync(':memory:')
    seed(database)
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1', observedAt: '2026-11-24T00:00:00.000Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-24',
        scheduledAt: '2026-11-24T13:30:00.000Z', sourceEventId: 'oct-final', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'published' as const, actual: '0.5%'
      }] as never })
    expect(rows(database)).toHaveLength(2)
    expect((database.prepare(`select count(*) n from mi_calendar_unmapped`).get() as { n: number }).n).toBe(0)
    database.close()
  })

  it('③ 停靠原因只有 duplicate 一个来源；合并后的原因也不许被改写成 no-standard-row', () => {
    const database = new DatabaseSync(':memory:')
    seed(database)
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1', observedAt: '2026-11-30T03:13:42.478Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-12-10',
        scheduledAt: '2026-12-10T13:30:00.000Z', sourceEventId: 'dec-reissue-2', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'unknown' as const
      }] as never })
    const parked = database.prepare(`select reason from mi_calendar_unmapped where source_key = 'dec-reissue-2'`)
      .get() as { reason: string }
    expect(parked.reason).toBe('duplicate')
    // 合并判据：这一条没有标准行（hasStandardRow=false），但原因必须保持 duplicate
    expect(mergedReasonOf([{ sourceId: 'dec-reissue-2', scheduledDate: '2026-12-10', title: 'CPI', reason: 'duplicate', hasStandardRow: false }]))
      .toBe('duplicate')
    database.close()
  })
})

/**
 * **改期之后再来一条同日的重发**（Chief 2026-12-10，真数据 `US.CORE_CPI.NSA.YOY / 2026-10`）：
 *
 * 真库那 179 组同期重复的来历是两步，不是一步：
 * 1. 源先报 11-10 那一行；2. 源换 id 再报一次、排期改成 12-10 —— 这一期还没值，闸门按**改期**
 *    把已有行的显示日期挪到 12-10（不新增行，这是对的）；
 * 3. 源再换 id 报一次，日期仍是 12-10 —— 闸门原来要求「排期真的变了」（`scheduled_date <> ?`），
 *    日期已经相等，于是**这一道闸没拦**，第二行带着新的 `first_scheduled_date` 插了进来。
 *
 * 修法不许新增第二套判据：把同一道闸的「日期必须不同」去掉，后面的值分支本来就分得清
 * 重复 / 改期 / 终值。红证：把那句 `and scheduled_date <> ?` 加回去 → 第二条用例红
 * （冒出第二行）；把闸门整个去掉 → 第一条用例红。
 */

/**
 * **改期之后再来一条同日的重发**（Chief 2026-12-10，真数据 `US.CORE_CPI.NSA.YOY / 2026-10`）。
 *
 * 真库那 179 组同期重复的来历是两步：源先报 11-10；换 id 再报、排期改成 12-10（这一期还没值，
 * 闸门按**改期**把显示日期挪过去，不新增行）；**再**换 id 报同一天——闸门原来要求「排期真的变了」，
 * 日期已相等就漏了，第二行带着新的 `first_scheduled_date` 插了进来。
 *
 * 修法不新增第二套判据：把同一道闸的「日期必须不同」去掉，后面的值分支本来就分得清
 * 重复 / 改期 / 终值。红证：加回 `and scheduled_date <> ?` → 第一条用例红（冒出第二行）。
 */
describe('同码同期闸门：改期之后同日重发也要拦住', () => {
  /** 已有行的形状**直接写库**：首次排期 11-10、显示日期已被改期挪到 12-10（真库行 832 的形状）。 */
  const seedMovedRow = (database: DatabaseSync, values: Readonly<Record<string, string>>) => {
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-10',
      scheduledDate: '2026-12-10', firstScheduledDate: '2026-11-10', scheduledAt: '2026-12-10T13:30:00.000Z',
      timePrecision: 'minute', status: values.actual === undefined ? 'scheduled' : 'published',
      valuesJson: JSON.stringify(values), valueState: values.actual === undefined ? 'missing' : 'present',
      identityKind: 'code', sourceProviderId: '0xrouter', sourceEventId: '["214585",78721]',
      parserVersion: 'v1', observedAt: '2026-11-10T13:31:00.000Z', firstSeenAt: '2026-11-10T13:31:00.000Z',
      eventType: 'economic-indicator'
    })
  }
  const rows = (database: DatabaseSync) => database.prepare(`select period_key, scheduled_date,
      first_scheduled_date, values_json from mi_calendar_events where metric_key = 'US.CORE_CPI.NSA.YOY'
      order by first_scheduled_date`).all() as Array<Record<string, unknown>>

  it('已发布、行已被改期到 12-10，再换 id 报同日同值 → 仍一行、停靠 duplicate', () => {
    const database = new DatabaseSync(':memory:')
    seedMovedRow(database, { actual: '2.8%', previous: '2.6%', consensus: '2.9%' })
    expect(rows(database)).toHaveLength(1)

    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1',
      observedAt: '2026-12-09T18:47:52.709Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-10', scheduledDate: '2026-12-10',
        scheduledAt: '2026-12-10T13:30:00.000Z', sourceEventId: '["215370",80525]', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'published' as const,
        actual: '2.8%', previous: '2.6%', consensus: '2.9%'
      }] as never })

    expect(rows(database)).toHaveLength(1)
    const parked = database.prepare(`select reason, raw_json from mi_calendar_unmapped
      where source_key = '["215370",80525]'`).all() as Array<{ reason: string; raw_json: string }>
    expect(parked.map((row) => row.reason)).toEqual(['duplicate'])
    expect(JSON.parse(parked[0]!.raw_json)).toMatchObject({ metricKey: 'US.CORE_CPI.NSA.YOY',
      periodKey: '2026-10', duplicateOf: '2026-11-10' })
    database.close()
  })

  it('还没发布时同日重发：并进已有行（不新增行）', () => {
    const database = new DatabaseSync(':memory:')
    seedMovedRow(database, { previous: '2.6%', consensus: '2.9%' })
    dualWriteMeasureRows(database, { providerId: '0xrouter', parserVersion: 'v1',
      observedAt: '2026-12-09T18:47:52.709Z',
      rows: [{
        countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-10', scheduledDate: '2026-12-10',
        scheduledAt: '2026-12-10T13:30:00.000Z', sourceEventId: '["215370",80525]', kind: 'indicator' as const,
        identityKind: 'code' as const, status: 'scheduled' as const, previous: '2.6%', consensus: '2.9%'
      }] as never })
    expect(rows(database)).toHaveLength(1)
    expect(rows(database)[0]).toMatchObject({ first_scheduled_date: '2026-11-10' })
    database.close()
  })
})

/**
 * **内容没变就不写**（2026-12-14，Chief 定）。
 *
 * 判据是「把这一笔写下去，库里这一行会不会有任何**内容**变化」。真库实测启动那一轮 3304 行里
 * 只有约 44 行值真的变了，其余 98.7% 是空写。这里钉住三件事：不变就整行不写（不 upsert、不写审计）、
 * 但 `observed_at` 必须照推（新鲜度只读 `max(observed_at)`）、值真变了必须照写。
 */
describe('内容没变就不写', () => {
  const official = (over: Record<string, unknown> = {}) => ({
    countryCode: 'US', metricKey: 'US.CORE_CPI.NSA.YOY', periodKey: '2026-10', scheduledDate: '2026-11-10',
    scheduledAt: '2026-11-10T13:30:00.000Z', sourceEventId: '["214585",78721]', kind: 'indicator' as const,
    identityKind: 'code' as const, status: 'published' as const,
    actual: '3.7%', previous: '3.4%',
    // 来源说了这条值是什么时候看到的：同一份历史重放时这个时刻不变，所以内容真的没变。
    dataObservedAt: '2026-11-10T12:30:00.000Z',
    ...over
  })
  const write = (database: DatabaseSync, observedAt: string, over: Record<string, unknown> = {}) =>
    dualWriteMeasureRows(database, { providerId: 'official', parserVersion: 'official-standard-rows-v1',
      observedAt, rows: [official(over)] as never })
  const stored = (database: DatabaseSync) => database.prepare(`select values_json, observed_at, parser_version,
      value_state, data_observed_at from mi_calendar_events`).get() as
    { values_json: string; observed_at: string; parser_version: string; value_state: string
      data_observed_at: string }

  it('同一笔内容再写一遍：written 0、skippedUnchanged 1，但 observed_at 照推、值不动', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const first = write(database, '2026-11-10T12:31:00.000Z')
    expect(first.written).toBe(1)
    expect(first.skippedUnchanged).toBe(0)
    const before = stored(database)

    const second = write(database, '2026-11-10T12:35:00.000Z')
    expect(second.failed).toBe(0)
    expect(second.written).toBe(0)
    expect(second.skippedUnchanged).toBe(1)
    const after = stored(database)
    // 内容是同一个：值、值区状态、解析版本都不许被空写推着走。
    expect(after.values_json).toBe(before.values_json)
    expect(after.value_state).toBe(before.value_state)
    expect(after.parser_version).toBe(before.parser_version)
    expect(after.data_observed_at).toBe(before.data_observed_at)
    // 只有写入时刻前进：不推就等于把刚确认过的日历判成过期。
    expect(after.observed_at).toBe('2026-11-10T12:35:00.000Z')
    database.close()
  })

  it('值真的变了：照写，不算跳写', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    write(database, '2026-11-10T12:31:00.000Z')
    const second = write(database, '2026-11-10T12:35:00.000Z', { actual: '3.8%' })
    expect(second.written).toBe(1)
    expect(second.skippedUnchanged).toBe(0)
    expect(JSON.parse(stored(database).values_json)).toMatchObject({ actual: '3.8%' })
    database.close()
  })

  it('整批提交失败：整批回滚，一笔都不留，并按整批失败上报', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    // 提交那一下炸掉（盘满、库被换走这类：不是某一行的错，是整批没落库）。
    const commitFails = {
      prepare: (sql: string) => database.prepare(sql),
      exec: (sql: string) => {
        if (sql === 'commit') throw new Error('disk I/O error')
        return database.exec(sql)
      },
      get isTransaction() { return database.isTransaction }
    } as unknown as DatabaseSync
    const counts = dualWriteMeasureRows(commitFails, { providerId: 'official',
      parserVersion: 'official-standard-rows-v1', observedAt: '2026-11-10T12:31:00.000Z',
      rows: [official()] as never })
    expect(database.prepare('select count(*) n from mi_calendar_events').get()).toMatchObject({ n: 0 })
    expect(database.isTransaction).toBe(false)
    expect(counts.written).toBe(0)
    expect(counts.failed).toBe(1)
    expect(counts.firstErrorCode).toBe('standard-write-failed')
    expect(counts.firstErrorMessage).toContain('disk I/O error')
    database.close()
  })

  it('单行坏不整批回滚：坏行记失败，好行照常落库', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const counts = dualWriteMeasureRows(database, { providerId: 'official',
      parserVersion: 'official-standard-rows-v1', observedAt: '2026-11-10T12:31:00.000Z',
      rows: [
        official(),
        // 数值列写入口只校验不解析：非法形状当场抛，这一笔不许落库。
        official({ metricKey: 'US.ADP.SA.CHANGE', sourceEventId: 'official-2', numericJson: 'not json' })
      ] as never })
    expect(counts.written).toBe(1)
    expect(counts.failed).toBe(1)
    expect(counts.firstErrorCode).toBe('standard-write-failed')
    expect(counts.firstErrorMessage).toContain('numeric-json-invalid')
    expect(database.prepare('select count(*) n from mi_calendar_events').get()).toMatchObject({ n: 1 })
    database.close()
  })
})

/**
 * **一次发布展开出的兄弟行，各自都要成行**（Chief 2026-12-15 授权修的真缺陷）。
 *
 * 现场：一次 PCE 发布（BEA 只发两个年率）按发布组展开成整组码，兄弟行共用一个 `sourceEventId`
 * （`siblingSourceEventId`：发布 id 对整族只有一条）。写完第一只兄弟行之后，后面几只按「发布 id」
 * 找行都找到它身上，于是被判成「与已落库那行内容相同」整行跳过——月率那一格于是永远没有行，
 * 卡片四格凑不齐（实测批 A `written=6 / skippedUnchanged=2`，缺 `US.CORE_PCE.SA.YOY` 与
 * `US.CORE_PCE.SA.MOM`）。
 *
 * 判据：**发布 id 说的是「同一次发布」，不是「同一行」**。按码建的每一条都要落成自己那一行。
 */
describe('一次发布展开出的兄弟行各自成行', () => {
  it('同一发布 id 下的每个测度都落一行，谁都不许被当成「和上一行一样」跳过', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    const base = {
      countryCode: 'US', periodKey: '2026-10', scheduledDate: '2026-11-25',
      scheduledAt: '2026-11-25T13:30:00.000Z'
    }
    const siblings = ['US.CORE_PCE.NSA.YOY', 'US.CORE_PCE.SA.YOY', 'US.CORE_PCE.SA.MOM']
    const counts = dualWriteMeasureRows(database, {
      providerId: 'macro-calendar-bea', parserVersion: 'official-standard-rows-v1',
      observedAt: '2026-11-25T13:31:00.000Z',
      rows: siblings.map((metricKey) => ({ ...base, metricKey, sourceEventId: 'US.CORE_PCE.2026-10',
        identityKind: 'code' as const, status: 'published' as const }))
    })
    const stored = database.prepare('select metric_key from mi_calendar_events order by metric_key').all()
    const rows = (stored as unknown as Array<{ metric_key: string }>).map((row) => row.metric_key)
    expect(rows).toEqual([...siblings].sort())
    expect(counts.written).toBe(3)
    expect(counts.skippedUnchanged).toBe(0)
    database.close()
  })
})
