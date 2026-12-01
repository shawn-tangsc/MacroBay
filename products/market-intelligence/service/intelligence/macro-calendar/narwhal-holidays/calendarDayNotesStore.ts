import type { DatabaseSync } from 'node:sqlite'

import { calendarDayNotePolicy, type CalendarDayNote, type CalendarDayNoteKind, type CalendarDayNoteStatus, type CalendarDayScopeKind } from './calendarDayNotesModel'
import type { UsEquityTradingDayClosures } from '../usEquityTradingDayClosures'

/**
 * `mi_calendar_day_notes` / `mi_calendar_day_note_fetch` 的读写（R47 技术方案 §2、§5.2、§6）。
 *
 * 三件必须分清的事：
 * - **「没有标记」与「没读到」**：前者要求「这一年两个 scope 都拉成功过」，后者由第二张表回答；
 *   不能拿「有没有行」代替状态，否则「读不到」会被画成「今天开市」。
 * - **`provisional` 只存不判**：所有判定型读取（渲染标记、交易日集合）都只认 `confirmed`。
 * - **闭集外的 `note_kind` 丢弃并计数**，不猜、不画（宁可不标，不许把「不知道」画成「开市」）。
 */
const notesTable = 'mi_calendar_day_notes'
const fetchTable = 'mi_calendar_day_note_fetch'

export type CalendarDayNoteFetch = Readonly<{
  year: number
  scopeKind: CalendarDayScopeKind
  scopeCode: string
  state: 'ok' | 'failed'
  /** `credential-missing` / `http-401` / `http-402` / `http-429` / `shape-invalid` / `network`。 */
  failureCode?: string
  fetchedAt: string
}>

/** 一个 scope 最近一次拉取的结果；`never` ＝这一年一次都没拉过（与 `failed` 是两件事）。 */
export type CalendarDayNoteFetchState = Readonly<{
  state: 'ok' | 'failed' | 'never'
  failureCode?: string
  fetchedAt?: string
}>

export function writeCalendarDayNotes(
  database: DatabaseSync,
  notes: readonly CalendarDayNote[],
  sourceProviderId: string
): number {
  const statement = database.prepare(
    `insert into ${notesTable}
       (day, scope_kind, scope_code, note_kind, holiday_key, holiday_name, day_type, status,
        close_local, open_local, source_provider_id, observed_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(day, scope_kind, scope_code, note_kind) do update set
       holiday_key = excluded.holiday_key, holiday_name = excluded.holiday_name,
       day_type = excluded.day_type, status = excluded.status,
       close_local = excluded.close_local, open_local = excluded.open_local,
       source_provider_id = excluded.source_provider_id, observed_at = excluded.observed_at`
  )
  let written = 0
  for (const note of notes) {
    statement.run(note.day, note.scopeKind, note.scopeCode, note.noteKind,
      note.holidayKey ?? null, note.holidayName ?? null, note.dayType ?? null, note.status ?? null,
      note.closeLocal ?? null, note.openLocal ?? null, sourceProviderId, note.observedAt)
    written += 1
  }
  return written
}

/** 记一次拉取结果。`failed` 不删旧行：旧年的休市照常显示，只有这一年退回「读不到」。 */
export function recordCalendarDayNoteFetch(database: DatabaseSync, fetch: CalendarDayNoteFetch): void {
  database.prepare(
    `insert or ignore into ${fetchTable} (year, scope_kind, scope_code, state, failure_code, fetched_at)
     values (?, ?, ?, ?, ?, ?)`
  ).run(fetch.year, fetch.scopeKind, fetch.scopeCode, fetch.state, fetch.failureCode ?? null, fetch.fetchedAt)
}

/**
 * 某个月的全部标记（含 `provisional`：调用方要能说「有这一行、但它还没确认」）。
 *
 * 未知 `note_kind` 的行在这里被丢掉并计数：表约束挡得住写入，挡不住「以后有人改约束」，
 * 而把未知值放过去就是让读侧去猜一个它不认识的档。
 */
export function readCalendarDayNotes(
  database: DatabaseSync,
  month: string
): Readonly<{ notes: readonly CalendarDayNote[]; dropped: number }> {
  const rows = database.prepare(
    `select day, scope_kind, scope_code, note_kind, holiday_key, holiday_name, day_type, status,
            close_local, open_local, observed_at
       from ${notesTable}
      where day >= ? and day < ?
      order by day, scope_kind, scope_code, note_kind`
  ).all(`${month}-01`, nextMonthFirstDay(month)) as unknown as readonly NoteRow[]
  const notes: CalendarDayNote[] = []
  let dropped = 0
  for (const row of rows) {
    if (!(calendarDayNotePolicy.kinds as readonly string[]).includes(row.note_kind)) { dropped += 1; continue }
    if (!(calendarDayNotePolicy.scopeKinds as readonly string[]).includes(row.scope_kind)) { dropped += 1; continue }
    notes.push(Object.freeze({
      day: row.day, scopeKind: row.scope_kind as CalendarDayScopeKind, scopeCode: row.scope_code,
      noteKind: row.note_kind as CalendarDayNoteKind,
      ...(row.holiday_key === null ? {} : { holidayKey: row.holiday_key }),
      ...(row.holiday_name === null ? {} : { holidayName: row.holiday_name }),
      ...(row.day_type === null ? {} : { dayType: row.day_type }),
      ...(row.status === 'confirmed' || row.status === 'provisional' ? { status: row.status as CalendarDayNoteStatus } : {}),
      ...(row.close_local === null ? {} : { closeLocal: row.close_local }),
      ...(row.open_local === null ? {} : { openLocal: row.open_local }),
      observedAt: row.observed_at
    }))
  }
  return Object.freeze({ notes: Object.freeze(notes), dropped })
}

/**
 * 这一年**交易所**那一路上**没有名字**的行数（`holiday_name` 为 NULL 或空白）。
 *
 * 签名只收交易所：联邦假日那一路的名字是解析器硬要求（`textOf(row.name)`，缺了整批拒收），
 * 恒为 0；这里要是收一个通用的 `scopeKind`，谁拿它去数联邦那一路就会静默得到 0，看不出自己数错了。
 *
 * 只数 `confirmed`：`provisional` 的行页面投影根本不画（`calendarDayNotesProjection` 直接丢），
 * 让一条读者看不见的临时行触发整年重拉是白花请求。
 *
 * 「拉过一次 `ok`」不等于「拉到了名字」：2026 那轮抓取发生在名字入表之前，12 行交易所
 * 休市 `holiday_name` 全是 NULL，而行标记仍是 `ok`。只照 `ok` 跳过，这一年就永远补不上
 * 名字——按「有没有名字」判新鲜，才让老库在启动时自动补一次（多读 12 行，代价可以忽略）。
 */
export function countCalendarDayNotesWithoutName(
  database: DatabaseSync,
  year: number,
  scopeCode: string
): number {
  const row = database.prepare(
    `select count(*) as n from ${notesTable}
      where day like ? and scope_kind = 'exchange' and scope_code = ?
        and (holiday_name is null or trim(holiday_name) = '')
        and status = 'confirmed'`
  ).get(`${year}-%`, scopeCode) as Readonly<{ n: number }> | undefined
  return row?.n ?? 0
}

/** 这一年的两个 scope 各自最近一次拉取的结果（`USA` 与 `XNYS`。缺的那一格是 `never`）。 */
export function readCalendarDayNoteFetchStates(
  database: DatabaseSync,
  year: number
): Readonly<{ country: CalendarDayNoteFetchState; exchange: CalendarDayNoteFetchState }> {
  const latest = (scopeKind: CalendarDayScopeKind): CalendarDayNoteFetchState => {
    const row = database.prepare(
      `select state, failure_code, fetched_at from ${fetchTable}
        where year = ? and scope_kind = ? order by fetched_at desc, rowid desc limit 1`
    ).get(year, scopeKind) as { state: string; failure_code: string | null; fetched_at: string } | undefined
    if (row === undefined) return Object.freeze({ state: 'never' as const })
    return Object.freeze({
      state: row.state === 'ok' ? 'ok' as const : 'failed' as const,
      ...(row.failure_code === null ? {} : { failureCode: row.failure_code }),
      fetchedAt: row.fetched_at
    })
  }
  return Object.freeze({ country: latest('country'), exchange: latest('exchange') })
}

/**
 * **「这一年休市表能不能用」的唯一判定**（R47 §5.2 / §6.1 / §6.3）。
 *
 * 过去两个消费者各判一次、判据还不一样：页面要 `country` 与 `exchange` 都 ok，交易日集合只要
 * `exchange` ok。于是假日接口挂掉时，日历说「读不到」，日报却继续按「表」算、也不说 basis——
 * 同一件事实两个说法，读者和日志都看不出哪句是真的。现在两处都读这一个函数的结果。
 *
 * 判据（**两个 scope 都 ok 才算可用**）与影响面：
 * - 任一 scope 没拉过 / 最近一次失败 → `unavailable`：日历不画标记（判据 3 不允许把「不知道」
 *   画成开市）；交易日集合同时退回规则（`basis='rule'`）并写 `trading-day-rule-fallback`。
 *   代价是规则不认特别休市（国葬那类），可能把那天算成交易日——所以那条日志必须留着。
 * - 读者自己关掉源 → `disabled`：同上按不可用处理，但理由不同（§6.3 明文要求 basis='rule'）。
 * - 两个 scope 都 ok → `available`：缺行＝那天确实没有休市 / 假日。
 */
export type CalendarDayNotesAvailability = Readonly<{
  state: 'available' | 'unavailable' | 'disabled'
  /** 这次判定给交易日计算的口径：表可用才是 `source`，其余一律 `rule`。 */
  basis: 'source' | 'rule'
  /** 只有 `unavailable` 时非空：缺的是哪一边（`country` 影响假日名，`exchange` 影响休市与半日市）。 */
  missingScopes: readonly CalendarDayScopeKind[]
  reason?: 'source-disabled'
}>

export function calendarDayNotesAvailability(
  database: DatabaseSync,
  year: number,
  options: Readonly<{ sourceEnabled?: boolean }> = {}
): CalendarDayNotesAvailability {
  // 源被读者关掉：不读表、不判断表，直接说「不可用」——理由与「读不到」分开。
  if (options.sourceEnabled === false) {
    return Object.freeze({
      state: 'disabled' as const, basis: 'rule' as const, missingScopes: Object.freeze([] as CalendarDayScopeKind[]),
      reason: 'source-disabled' as const
    })
  }
  const states = readCalendarDayNoteFetchStates(database, year)
  const missingScopes: CalendarDayScopeKind[] = []
  if (states.country.state !== 'ok') missingScopes.push('country')
  if (states.exchange.state !== 'ok') missingScopes.push('exchange')
  return missingScopes.length === 0
    ? Object.freeze({ state: 'available' as const, basis: 'source' as const, missingScopes: Object.freeze([] as CalendarDayScopeKind[]) })
    : Object.freeze({
      state: 'unavailable' as const, basis: 'rule' as const, missingScopes: Object.freeze(missingScopes)
    })
}

/**
 * 交易日判定要的集合：**确认过**的休市日与半日市收盘时刻。
 *
 * 返回 `undefined` ＝「这一年没有可用的表」（没拉过、拉失败、源被关掉、或调用方要的年份里有缺）——
 * 调用方据此走规则兜底并记 `basis='rule'`，**不许静默换口径**。判据来自
 * `calendarDayNotesAvailability`，与页面那一侧**同一次判断**：`country` 失败也算不可用。
 */
export function loadUsEquityTradingDayClosures(
  database: DatabaseSync,
  years: readonly number[],
  options: Readonly<{ sourceEnabled?: boolean }> = {}
): UsEquityTradingDayClosures | undefined {
  const wanted = [...new Set(years)].filter((year) => Number.isInteger(year)).sort()
  if (wanted.length === 0) return undefined
  // 任一年不可用：整段退回规则——半张表比没有表更危险（一半用事实、一半用近似还不标）。
  for (const year of wanted) {
    if (calendarDayNotesAvailability(database, year, options).basis !== 'source') return undefined
  }
  const days = database.prepare(
    `select day, note_kind, scope_kind, close_local, holiday_name from ${notesTable}
      where status = 'confirmed' and substr(day, 1, 4) in (${wanted.map(() => '?').join(', ')})
        and ((scope_kind = 'exchange' and scope_code = ? and note_kind in ('closed','early-close','late-open'))
          or (scope_kind = 'country' and scope_code = ? and note_kind = 'holiday'))`
  ).all(...wanted.map(String), 'XNYS', 'USA') as unknown as readonly {
    day: string; note_kind: string; scope_kind: string; close_local: string | null; holiday_name: string | null
  }[]
  const closed = new Set<string>()
  const earlyClose = new Map<string, string>()
  const lateOpen = new Set<string>()
  // 两个口径的名字各收一份，最后按「联邦名优先、交易所名兜底」合成一次——名字规则只在这一处判，
  // 呈现侧不许再各判一次（那正是同一天两种叫法的来源）。
  const federalNames = new Map<string, string>()
  const exchangeNames = new Map<string, string>()
  for (const row of days) {
    if (row.note_kind === 'holiday') {
      if (row.scope_kind === 'country' && row.holiday_name !== null) federalNames.set(row.day, row.holiday_name)
      continue
    }
    if (row.scope_kind !== 'exchange') continue
    if (row.holiday_name !== null && row.holiday_name.trim().length > 0) exchangeNames.set(row.day, row.holiday_name)
    if (row.note_kind === 'closed') closed.add(row.day)
    else if (row.note_kind === 'early-close') {
      if (row.close_local !== null) earlyClose.set(row.day, row.close_local)
    } else if (row.note_kind === 'late-open') lateOpen.add(row.day)
  }
  const names = new Map<string, string>()
  // 只为「这一天确实是交易场所的特殊日」命名：联邦假日里交易场所照常开市的那几天（哥伦布日那类）
  // 不是休市日，给它们带名字会让「名字」和「休市」各说一件事。
  for (const day of new Set([...closed, ...earlyClose.keys(), ...lateOpen])) {
    const name = federalNames.get(day) ?? exchangeNames.get(day)
    if (name !== undefined) names.set(day, name)
  }
  return Object.freeze({
    closed, earlyClose,
    ...(names.size === 0 ? {} : { names }),
    ...(lateOpen.size === 0 ? {} : { lateOpen })
  })
}

type NoteRow = Readonly<{
  day: string; scope_kind: string; scope_code: string; note_kind: string
  holiday_key: string | null; holiday_name: string | null; day_type: string | null; status: string | null
  close_local: string | null; open_local: string | null; observed_at: string
}>

function nextMonthFirstDay(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return monthNumber === 12 ? `${year + 1}-01-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}-01`
}
