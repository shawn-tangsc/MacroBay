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
 * 交易日判定要的集合：**确认过**的休市日与半日市收盘时刻。
 *
 * 返回 `undefined` ＝「这一年没有可用的表」（没拉过、拉失败、或调用方要的年份里有缺）——
 * 调用方据此走规则兜底并记 `basis='rule'`，**不许静默换口径**。
 */
export function loadUsEquityTradingDayClosures(
  database: DatabaseSync,
  years: readonly number[]
): UsEquityTradingDayClosures | undefined {
  const wanted = [...new Set(years)].filter((year) => Number.isInteger(year)).sort()
  if (wanted.length === 0) return undefined
  // 任一年没有成功拉过：整段退回规则——半张表比没有表更危险（一半用事实、一半用近似还不标）。
  for (const year of wanted) {
    if (readCalendarDayNoteFetchStates(database, year).exchange.state !== 'ok') return undefined
  }
  const days = database.prepare(
    `select day, note_kind, close_local from ${notesTable}
      where scope_kind = 'exchange' and scope_code = ? and note_kind in ('closed','early-close')
        and status = 'confirmed' and substr(day, 1, 4) in (${wanted.map(() => '?').join(', ')})`
  ).all('XNYS', ...wanted.map(String)) as unknown as readonly { day: string; note_kind: string; close_local: string | null }[]
  const closed = new Set<string>()
  const earlyClose = new Map<string, string>()
  for (const row of days) {
    if (row.note_kind === 'closed') closed.add(row.day)
    else if (row.close_local !== null) earlyClose.set(row.day, row.close_local)
  }
  return Object.freeze({ closed, earlyClose })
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
