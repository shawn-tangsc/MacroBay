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

/**
 * 档位名 → 提前分钟数（**唯一一处**；`calendarBroadcastSlotOf` 的反向）。
 *
 * 只给**能重发的那几档**答案：`manual`/`daytype`/`other` 没有「提前多少分钟」这层含义，
 * 返回 `undefined`——重发入口据此说「这一档不支持重试」，不拿一个编出来的分钟数去凑。
 */
export function calendarBroadcastOffsetOf(slot: CalendarBroadcastTier): 1440 | 120 | 60 | 10 | undefined {
  if (slot === '24h') return 1440
  if (slot === '2h') return 120
  if (slot === '1h') return 60
  if (slot === '10min') return 10
  return undefined
}

/**
 * 提交结果闭集（2026-12-09 用户：对象、发布时刻、档位、条数、提交结果）。
 *
 * `submitted` 取代原来的 `delivered`（老行里存的是旧名，读侧映射过来）；`partial` = 多通道里
 * 只到了一部分；`skipped` = 这一档判定不该发（不是失败，也不许在殿上冒充已发布）。
 */
export const calendarBroadcastSubmitStates = Object.freeze(['submitted', 'partial', 'failed', 'skipped'] as const)
export type CalendarBroadcastSubmitState = (typeof calendarBroadcastSubmitStates)[number]

/** 只是「依据什么档位筛的」，不是播报时间档（时间档在 `slot`）。 */
export const calendarBroadcastImportanceTiers = Object.freeze(['all', 'high', 'medium+'] as const)
export type CalendarBroadcastImportanceTier = (typeof calendarBroadcastImportanceTiers)[number]

/**
 * 「这一批为什么是 0 条」的闭集：`null` = 窗口内确实没有事件；两个码 = 我们读不到。
 * 从前 `item_count = 0` 把两种事实混成一个数。
 */
export const calendarBroadcastGapCodes = Object.freeze(['calendar-unavailable', 'source-disabled'] as const)
export type CalendarBroadcastGapCode = (typeof calendarBroadcastGapCodes)[number]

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
  /** 提交结果（闭集）：真发出去了 / 部分通道 / 没成 / 这一档不该发。没成必须带失败码。 */
  /**
   * 殿上那一行要的**候选事实**：期次与机构预期（用户 2026-12-11）。
   * **不入库**（表里没有这两列，也不该有：播报日志是快照，期次/预期在改期或修订后会漂），
   * 只在 `onRecorded` 的回调载荷里带给写点用一次。
   */
  workLogFacts?: Readonly<{ items?: readonly Readonly<{ periodKey?: string; consensus?: string }>[]
    periodKey?: string; consensus?: string }>
  submit:
    /** `delivered` 是旧名，写侧照收并落成 `submitted`——换名字不该让现有调用点编译不过。 */
    | Readonly<{ state: 'submitted' | 'partial' | 'delivered' }>
    | Readonly<{ state: 'failed'; failureCode: string }>
    /**
     * **这一档没发**（用户 2026-12-09）：单档窗口过了仍未播，落一行带原因，复盘区能看见
     * 「这一档错过了」；它**不进已发布栏**（读口只认 submitted/partial）。
     */
    | Readonly<{ state: 'skipped'; failureCode?: string }>
    | Readonly<{ state: 'skipped' }>
  submittedAt: string
  /** 按什么档位筛的这一批（`null` = 老行没记）。 */
  importanceTier?: CalendarBroadcastImportanceTier
  /** 对象的机读身份（`eventKey|periodKey`）；`items` 是给人看的名字，两者不互相顶替。 */
  itemKeys?: readonly string[]
  /**
   * 每条的**纯指标名**（不带国家）：殿上那一行的 `object` 只放指标名（用户 2026-12-11）。
   * 要**落到 `object_names_json`**：启动对账会重读这一行，纯名字只在内存里给一次的话，
   * 补记出来的那一行又会把国家拼进 `object`。`items` 仍带国家（手机那行要「美国 非农就业」）。
   */
  objectNames?: readonly string[]
  /** 期次与机构预期（2026-12-11）：殿上那一行要用，取值只在播报那一刻。 */
  periodKey?: string
  consensus?: string
  /** 每通道的回执（通道名 + 回执 id + 时刻）；凭 `submittedAt` 分不出「发给谁了」。 */
  deliveryRefs?: readonly Readonly<{ channel: string; ref?: string; at?: string }>[]
  /** 0 条的两种事实：`null`/缺省 = 窗口内确实没有；有码 = 读不到。 */
  gapCode?: CalendarBroadcastGapCode
  /** 重发：指向第一次那条的 id；首次不给。 */
  retryOf?: string
  /** 第几次尝试（1 = 首次）。 */
  attempt?: number
}>

export type CalendarBroadcastLogRow = Readonly<{
  id: string
  /**
   * 这一批的**批 id**（不含尝试状态后缀）：对账按它找「同一批」。
   * 不许拿 `id` 当批 id——`id` 是「批 id + 提交状态」，拿它当批 id 会让同一批在殿上多出一行
   * （2026-12-11 真库：同一批一条有参数、一条空 `{}`）。
   */
  batchId: string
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
  /** 以下六项为 null/缺省＝**没记**（老行），读侧不许补一个看起来像结论的值。 */
  importanceTier?: CalendarBroadcastImportanceTier
  itemKeys?: readonly string[]
  /** 纯指标名（不带国家）：殿上 `object` 只认它；缺省＝老行没记，由内容模块退回 `items`。 */
  objectNames?: readonly string[]
  deliveryRefs?: readonly Readonly<{ channel: string; ref?: string; at?: string }>[]
  gapCode?: CalendarBroadcastGapCode
  retryOf?: string
  attempt?: number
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
  -- 值域在库层放开：老行存的是旧名 'delivered'，读侧映射成 'submitted'（不许因为改名读不出老行）。
  submit_state text not null default 'submitted',
  failure_code text,
  submitted_at text not null,
  -- 以下六列为 2026-12-09 新增：全部**可空、无默认**——老行读出来是「没记」，不是编一个值。
  importance_tier text check(importance_tier is null or importance_tier in ('all','high','medium+')),
  item_keys_json text,
  -- 纯指标名（不带国家，2026-12-11）：殿上 object 只认它；对账跨进程也要读得到，所以得落库。
  object_names_json text,
  delivery_refs_json text,
  gap_code text check(gap_code is null or gap_code in ('calendar-unavailable','source-disabled')),
  retry_of_id text,
  attempt integer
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
  onRecorded?: (row: Readonly<{
    batchId: string; submittedAt: string; failureCode?: string
    /**
     * **档位与这一行自己的摘要必须带出来**（2026-12-14 真机）：殿行内容模块要靠
     * `slot === 'daytype'` 判「说的是发生日、不写发布日」，靠 `summary` 在规则日程那行
     * 显示「当时到底说了什么」。这两个字段原来只在读口 `list()` 里有，实时那一跳没有，
     * 于是那两处口径在运行时从来没生效过（用例直接调内容模块，看不见这个断点）。
     */
    slot: CalendarBroadcastTier
    summary: string
    /** 这一批自己的事实：殿上那一行的对象名与发布时刻从这里取，不按「现在」重算。 */
    items: readonly string[]
    scheduledAt: string
    itemKeys?: readonly string[]
    /** 纯指标名（不带国家）：殿上 `object` 只从这里取；缺省时退回 `items`。 */
    objectNames?: readonly string[]
    periodKey?: string
    consensus?: string
  }>) => void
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
    // 2026-12-09：档位、对象键、通道回执、0 条的两种事实、重发链。可空无默认，老行即「没记」。
    addColumn('importance_tier', 'importance_tier text')
    addColumn('item_keys_json', 'item_keys_json text')
    // 2026-12-11：殿上 object 只放指标名——纯名字要能跨进程读到（启动对账会重读这一行）。
    addColumn('object_names_json', 'object_names_json text')
    addColumn('delivery_refs_json', 'delivery_refs_json text')
    addColumn('gap_code', 'gap_code text')
    addColumn('retry_of_id', 'retry_of_id text')
    addColumn('attempt', 'attempt integer')
    database.exec(migrateLegacySlotsSql)
    ready = true
  }

  const toRow = (raw: Record<string, unknown>): CalendarBroadcastLogRow => {
    const items = String(raw.objects ?? '').split('\n').filter((item) => item !== '')
    const rawState = String(raw.submit_state)
    // 老行存的是旧名 `delivered`：读成 `submitted`，不许因为改名把历史播报读丢。
    const submitState: CalendarBroadcastSubmitState =
      rawState === 'failed' ? 'failed'
        : rawState === 'partial' ? 'partial'
          : rawState === 'skipped' ? 'skipped'
            : 'submitted'
    return {
      id: String(raw.id),
      // `id` 的尾巴是我们自己写的「提交状态（+ 第几次尝试）」；批身份只到尾巴之前。
      batchId: String(raw.id).replace(/(?::(?:delivered|submitted|partial|failed|skipped)(?:#\d+)?)$/u, ''),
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
      submittedAt: String(raw.submitted_at),
      // 以下：空就是**没记**（老行），不补一个看起来像结论的值。
      ...(raw.importance_tier === null || raw.importance_tier === undefined
        ? {} : { importanceTier: String(raw.importance_tier) as CalendarBroadcastImportanceTier }),
      ...(readJsonArray(raw.item_keys_json) === undefined ? {} : { itemKeys: readJsonArray(raw.item_keys_json)! as readonly string[] }),
      // 老行没有这一列：缺省即「没记」，读侧不补名字、由内容模块退回 `items`。
      ...(readJsonArray(raw.object_names_json) === undefined ? {} : { objectNames: readJsonArray(raw.object_names_json)! as readonly string[] }),
      ...(readJsonArray(raw.delivery_refs_json) === undefined
        ? {} : { deliveryRefs: readJsonArray(raw.delivery_refs_json)! as readonly Readonly<{ channel: string; ref?: string; at?: string }>[] }),
      ...(raw.gap_code === null || raw.gap_code === undefined ? {} : { gapCode: String(raw.gap_code) as CalendarBroadcastGapCode }),
      ...(raw.retry_of_id === null || raw.retry_of_id === undefined ? {} : { retryOf: String(raw.retry_of_id) }),
      ...(raw.attempt === null || raw.attempt === undefined ? {} : { attempt: Number(raw.attempt) })
    }
  }

  const read = (state: 'delivered' | 'all', limit: number): readonly CalendarBroadcastLogRow[] => {
    ensure()
    // 殿上那一栏只认真发出去的：`submitted` / `partial`（含老名字 `delivered`）；失败与「没该发」不冒充已发布。
    const where = state === 'delivered' ? "where submit_state in ('delivered','submitted','partial')" : ''
    const rows = database.prepare(`select id, trigger, slot, scheduled_at, country_code, item_count, objects,
        summary, submit_state, failure_code, submitted_at, importance_tier, item_keys_json, object_names_json,
        delivery_refs_json, gap_code, retry_of_id, attempt
      from ${calendarBroadcastLogPolicy.table} ${where}
      order by submitted_at desc, id desc limit ?`).all(limit) as unknown as
      ReadonlyArray<Record<string, unknown>>
    return rows.map(toRow)
  }

  return {
    /** 这一批是否已经有过任何记录（`auto:<dedupeKey>` 前缀）：单档错过只在**没发过**时补一行。 */
    hasAnyFor(idPrefix: string): boolean {
      ensure()
      return database.prepare(`select 1 from ${calendarBroadcastLogPolicy.table} where id like ? limit 1`)
        .get(`${idPrefix}%`) !== undefined
    },
    /**
     * 写一行。**id 接上状态**：同一批先失败后成功是两条尝试，不该把后者被前者挡掉；
     * 同一批同一状态重复写仍然只留一行（自动播报一拍扫两次是常态）。
     */
    record(row: CalendarBroadcastLogWrite): void {
      ensure()
      /**
       * 重发不覆盖（用户 2026-12-09）：第 `attempt` 次就在 id 后面加 `#attempt`，并写 `retry_of_id`
       * 指向第一次那条。原行一个字不动——「同一窗口发过几次、每次结果」都要查得到。
       */
      const attempt = row.attempt ?? 1
      const id = `${row.id}:${row.submit.state}${attempt > 1 ? `#${attempt}` : ''}`
      const inserted = database.prepare(`insert or ignore into ${calendarBroadcastLogPolicy.table}
        (id, trigger, slot, scheduled_at, country_code, item_count, objects, summary, submit_state, failure_code,
         submitted_at, importance_tier, item_keys_json, object_names_json, delivery_refs_json, gap_code, retry_of_id, attempt)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, row.trigger, row.slot, row.scheduledAt, row.countryCode ?? null,
        row.items.length, row.items.join('\n'), row.summary,
        row.submit.state === 'delivered' ? 'submitted' : row.submit.state,
        'failureCode' in row.submit ? (row.submit.failureCode ?? null) : null, row.submittedAt,
        row.importanceTier ?? null,
        row.itemKeys === undefined ? null : JSON.stringify(row.itemKeys),
        row.objectNames === undefined ? null : JSON.stringify(row.objectNames),
        row.deliveryRefs === undefined ? null : JSON.stringify(row.deliveryRefs),
        row.gapCode ?? null,
        row.retryOf ?? null,
        row.attempt ?? null)
      // 写失败（日志口抛错）不许把已经提交的播报变成失败：补记是记录，不是业务前置。
      if (Number(inserted.changes) === 1) {
        try {
          onRecorded?.({
            batchId: row.id, submittedAt: row.submittedAt,
            slot: row.slot, summary: row.summary,
            items: row.items, scheduledAt: row.scheduledAt,
            ...(row.itemKeys === undefined ? {} : { itemKeys: row.itemKeys }),
            ...(row.objectNames === undefined ? {} : { objectNames: row.objectNames }),
            ...(row.workLogFacts === undefined ? {} : { workLogFacts: row.workLogFacts }),
            ...(row.periodKey === undefined ? {} : { periodKey: row.periodKey }),
            ...(row.consensus === undefined ? {} : { consensus: row.consensus }),
            // 失败与「这一档跳过」都带原因码：殿行靠它说清「为什么没发」，不再显示「未记录原因」。
            ...(row.submit.state === 'failed' ? { failureCode: row.submit.failureCode }
              : row.submit.state === 'skipped' && 'failureCode' in row.submit && row.submit.failureCode !== undefined
                ? { failureCode: row.submit.failureCode } : {})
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

/** JSON 数组列：空串/坏 JSON 都当没记（老行与手改库不许把整行读挂）。 */
function readJsonArray(raw: unknown): readonly unknown[] | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed : undefined
  } catch { return undefined }
}
