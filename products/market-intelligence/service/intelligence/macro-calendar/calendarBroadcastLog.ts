import type { DatabaseSync } from 'node:sqlite'

/**
 * **播报记录行**（用户 2026-12-04）：每一批播报提交后写一行，供「十二生肖殿」时间轴读取。
 *
 * 为什么落在日历库：播报是日历这条线的产出（标题、批、时刻都由它算），分析库不该为它开表；
 * 分析线的时间轴读口来读这一栏（只读）。**读不到 ≠ 没有**：读失败是错误态，空数组才是「没有播报」。
 *
 * 2026-12-09「记录先修」（用户点的）三条：
 * - **档位只许固定枚举**：以前自动播报把档位写成分钟数 `1440/120/60/10`，而殿上那份闭集只认
 *   `24h/2h/1h/10min`，于是**所有自动播报行都落成 `other`**、档位这一列等于没有。现在写的是
 *   档位名，映射只有 `calendarBroadcastSlotOf` 一处；老行在打开库时一次 UPDATE 修回来。
 * - **提交失败也落一行**：以前只有真发到手机才写，失败只进 `app.log`，「这一场没播」和
 *   「播了没发出去」分不开。失败行带失败码；**殿上读口只取 `delivered`**——一条没发出去的行
 *   不许在殿上冒充「已发布」，复盘用 `listAttempts` 看全部尝试。
 * - **记录里存对象名**：以前只留一个条数，回头查「那次播的是哪几项」只能靠正文摘要。
 */
export const calendarBroadcastLogPolicy = Object.freeze({
  table: 'mi_calendar_broadcast_log',
  /** 时间轴一屏够用的条数上限：只按提交时刻倒序取最近这些。 */
  defaultLimit: 50
})

/**
 * 档位闭集：四档节奏 + 手动 + 日期类那一拍；`other` 只给「以后加的档」兜底，不许拿它当正常值。
 * 与殿上 `KNOWN_TIERS` 同一套名字——两处各存一份是可以的，**取值必须逐字相等**。
 */
export const calendarBroadcastTiers = Object.freeze(['24h', '2h', '1h', '10min', 'manual', 'daytype', 'other'] as const)
export type CalendarBroadcastTier = (typeof calendarBroadcastTiers)[number]

/**
 * 提前分钟数 → 档位名（**唯一一处**）。
 *
 * 不写 `String(offsetMinutes)`：那正是「档位全落 other」的来源。未来的新档在这里加一行；
 * 没加的档落 `other`——诚实地说「这个档还不认识」，而不是编一个名字。
 */
export function calendarBroadcastSlotOf(offsetMinutes: number): CalendarBroadcastTier {
  if (offsetMinutes >= 1440) return '24h'
  if (offsetMinutes === 120) return '2h'
  if (offsetMinutes === 60) return '1h'
  if (offsetMinutes === 10) return '10min'
  return 'other'
}

export type CalendarBroadcastSubmitState = 'delivered' | 'failed'

/**
 * 要写的一行。**`id` 是这一批播报的身份**，状态由 `record` 接在后面（见下面的注释），
 * 所以「先失败后成功」的两条尝试都能留下来，而且同态重复写不会新增行。
 */
export type CalendarBroadcastLogWrite = Readonly<{
  id: string
  /** `manual` = 读者点按钮；`auto` = 四档/日期类定时那一拍。 */
  trigger: 'manual' | 'auto'
  /** 档位：只许 `calendarBroadcastTiers` 里的名字。 */
  slot: CalendarBroadcastTier
  /** 这一批发布的时刻（UTC ISO）。 */
  scheduledAt: string
  countryCode?: string
  /** 这一批列出来的对象名（逐条；条数由它给，不再另报一个数）。 */
  items: readonly string[]
  /** 给人看的一行摘要（殿上那一行用）；**不是**结构化事实。 */
  summary: string
  /** 提交结果：发到手机了，还是没成（没成必须带失败码）。 */
  submit: Readonly<{ state: 'delivered' }> | Readonly<{ state: 'failed'; failureCode: string }>
  submittedAt: string
}>

export type CalendarBroadcastLogRow = Readonly<{
  id: string
  trigger: 'manual' | 'auto'
  slot: CalendarBroadcastTier
  scheduledAt: string
  countryCode?: string
  items: readonly string[]
  /** 对象条数（由 `items` 给；老行没有对象名时退回库里那一列）。 */
  itemCount: number
  summary: string
  submitState: CalendarBroadcastSubmitState
  failureCode?: string
  submittedAt: string
}>

const createSql = `create table if not exists ${calendarBroadcastLogPolicy.table} (
  id text primary key,
  trigger text not null check(trigger in ('manual','auto')),
  slot text not null,
  scheduled_at text not null,
  country_code text,
  item_count integer not null,
  objects text not null default '',
  summary text not null,
  submit_state text not null default 'delivered',
  failure_code text,
  submitted_at text not null
)`

/** 老库的档位是分钟数：开库时一次改回档位名（幂等，改过的不会再命中）。 */
const migrateLegacySlotsSql = `update ${calendarBroadcastLogPolicy.table} set slot = case slot
    when '1440' then '24h'
    when '120' then '2h'
    when '60' then '1h'
    when '10' then '10min'
    else slot end
  where slot in ('1440','120','60','10')`

/** 档位不是闭集里那个名字时读成 `other`（老库、手改过的库都不许让整栏读不到）。 */
function tierOf(raw: string): CalendarBroadcastTier {
  return (calendarBroadcastTiers as readonly string[]).includes(raw)
    ? raw as CalendarBroadcastTier
    : 'other'
}

export function createCalendarBroadcastLog(
  database: DatabaseSync,
  /**
   * W5 的落点：这一批的尝试真的写进日历库之后叫一次（跨库，事后补记；业务成功即成功）。
   * 只在**真的插进一行**时叫——`insert or ignore` 撞上重复的那次不算新的状态变化。
   */
  onRecorded?: (row: Readonly<{ batchId: string; submittedAt: string; failureCode?: string }>) => void
) {
  let ready = false

  /**
   * 建表 + 补列 + 修老档位。**幂等**：用 `pragma table_info` 判断列在不在，
   * 缺了才 `alter table add column`（与日历库其它表同一套做法，不引迁移 marker）。
   */
  const ensure = (): void => {
    if (ready) return
    database.exec(createSql)
    const columns = new Set(
      (database.prepare(`select name from pragma_table_info('${calendarBroadcastLogPolicy.table}')`).all() as unknown as
        ReadonlyArray<{ name: string }>).map((column) => column.name)
    )
    const addColumn = (name: string, ddl: string): void => {
      if (!columns.has(name)) database.exec(`alter table ${calendarBroadcastLogPolicy.table} add column ${ddl}`)
    }
    addColumn('objects', "objects text not null default ''")
    addColumn('submit_state', "submit_state text not null default 'delivered'")
    addColumn('failure_code', 'failure_code text')
    database.exec(migrateLegacySlotsSql)
    ready = true
  }

  const toRow = (raw: Record<string, unknown>): CalendarBroadcastLogRow => {
    const items = String(raw.objects ?? '').split('\n').filter((item) => item !== '')
    const submitState = String(raw.submit_state) === 'failed' ? 'failed' as const : 'delivered' as const
    return {
      id: String(raw.id),
      trigger: String(raw.trigger) === 'manual' ? 'manual' as const : 'auto' as const,
      slot: tierOf(String(raw.slot)),
      scheduledAt: String(raw.scheduled_at),
      ...(raw.country_code === null || raw.country_code === undefined ? {} : { countryCode: String(raw.country_code) }),
      items,
      // 老行没存对象名（`objects` 是补列时的空串）：退回库里那一列，条数不丢。
      itemCount: items.length > 0 ? items.length : Number(raw.item_count),
      summary: String(raw.summary),
      submitState,
      ...(raw.failure_code === null || raw.failure_code === undefined ? {} : { failureCode: String(raw.failure_code) }),
      submittedAt: String(raw.submitted_at)
    }
  }

  const read = (state: 'delivered' | 'all', limit: number): readonly CalendarBroadcastLogRow[] => {
    ensure()
    const where = state === 'delivered' ? "where submit_state <> 'failed'" : ''
    const rows = database.prepare(`select id, trigger, slot, scheduled_at, country_code, item_count, objects,
        summary, submit_state, failure_code, submitted_at
      from ${calendarBroadcastLogPolicy.table} ${where}
      order by submitted_at desc, id desc limit ?`).all(limit) as unknown as
      ReadonlyArray<Record<string, unknown>>
    return rows.map(toRow)
  }

  return {
    /**
     * 写一行。**id 接上状态**：同一批先失败后成功是两条尝试，不该把后者被前者挡掉；
     * 同一批同一状态重复写仍然只留一行（自动播报一拍扫两次是常态）。
     */
    record(row: CalendarBroadcastLogWrite): void {
      ensure()
      const id = `${row.id}:${row.submit.state}`
      const inserted = database.prepare(`insert or ignore into ${calendarBroadcastLogPolicy.table}
        (id, trigger, slot, scheduled_at, country_code, item_count, objects, summary, submit_state, failure_code, submitted_at)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, row.trigger, row.slot, row.scheduledAt, row.countryCode ?? null,
        row.items.length, row.items.join('\n'), row.summary, row.submit.state,
        row.submit.state === 'failed' ? row.submit.failureCode : null, row.submittedAt)
      // 写失败（日志口抛错）不许把已经提交的播报变成失败：补记是记录，不是业务前置。
      if (Number(inserted.changes) === 1) {
        try {
          onRecorded?.({
            batchId: row.id, submittedAt: row.submittedAt,
            ...(row.submit.state === 'failed' ? { failureCode: row.submit.failureCode } : {})
          })
        } catch (error) {
          console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey: `broadcast:${row.id}`, message: error instanceof Error ? error.message : String(error) })
        }
      }
    },
    /** 殿上读口：**只取真发到手机的**。空数组＝确实没有播报；抛错＝读不到（调用方走错误态）。 */
    list(limit = calendarBroadcastLogPolicy.defaultLimit): readonly CalendarBroadcastLogRow[] {
      return read('delivered', limit)
    },
    /** 复盘/诊断读口：全部尝试（含失败那一行与失败码），按提交时刻倒序。 */
    listAttempts(limit = calendarBroadcastLogPolicy.defaultLimit): readonly CalendarBroadcastLogRow[] {
      return read('all', limit)
    }
  }
}

export type CalendarBroadcastLog = ReturnType<typeof createCalendarBroadcastLog>

/**
 * 殿上能读到的两把口子（形状只在这里定一次）：
 * - `list`：**已发布**——真发到手机的那些行，殿上那一栏只认它；
 * - `listAttempts`：**全部尝试**——含提交失败那一行与失败码，复盘看「失败了、为什么、试了几次」。
 *
 * 两把口子必须一起交出去：只给 `list` 的时候，失败了的那一场在殿上等于没发生过。
 * 分析侧读口是 `createCalendarBroadcastReader`，它要的正是这个对象。
 */
export type CalendarBroadcastReadout = Readonly<{
  list: () => readonly CalendarBroadcastLogRow[]
  listAttempts: () => readonly CalendarBroadcastLogRow[]
}>

export function calendarBroadcastReadout(log: CalendarBroadcastLog): CalendarBroadcastReadout {
  return Object.freeze({
    list: () => log.list(),
    listAttempts: () => log.listAttempts()
  })
}
