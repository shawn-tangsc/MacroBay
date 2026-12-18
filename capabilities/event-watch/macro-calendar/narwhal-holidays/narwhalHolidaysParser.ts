import { calendarDayNotePolicy } from './calendarDayNotesModel'
import type { CalendarDayNote, CalendarDayNoteStatus } from './calendarDayNotesModel'
import { narwhalHolidaysPolicy } from './narwhalHolidaysPolicy'

/**
 * 把 Narwhal 的两类响应翻成**按天的行**。三条判据来自技术方案 §2.1/§4：
 *
 * 1. **形状不认识 = 整批拒收**（`shape-invalid`）。字段改名、类型变了、国家/交易所不是我们要的，
 *    都不能靠「猜一个默认值」继续——那会把「源变了」画成「今天开市」。
 * 2. **认识但这一行不该进表 = 丢弃并计数**：别的 scope、别的年份、分会区（`subdivision_codes`
 *    非空）、闭集外的 `day_type`、`provisional` 之外的状态。计数要能证明「是丢弃，不是没有」。
 * 3. **源没给可见时刻才用策略兜底**，并单独计数（`ruleFilledTimes`，诊断 `session-time-from-rule`）。
 */
export type NarwhalDayNotesParseResult = Readonly<{
  notes: readonly CalendarDayNote[]
  /** 响应里的条数（含被丢弃的）：拉取后要能断言「写进去的 + 丢掉的 == 响应条数」。 */
  rows: number
  dropped: number
  ruleFilledTimes: number
}>

export type NarwhalDayNotesParse =
  | Readonly<{ state: 'ok'; result: NarwhalDayNotesParseResult }>
  | Readonly<{ state: 'shape-invalid' }>

export function parseNarwhalHolidays(body: unknown, input: Readonly<{ year: number; observedAt: string }>): NarwhalDayNotesParse {
  if (!canonicalInstant(input.observedAt)) return { state: 'shape-invalid' }
  const root = objectOf(body)
  if (root === undefined) return { state: 'shape-invalid' }
  // 要的是 USA：回来的是别的国家，整批不可信。
  if (root.country !== undefined && root.country !== narwhalHolidaysPolicy.country) return { state: 'shape-invalid' }
  const rows = arrayOf(root.holidays)
  if (rows === undefined) return { state: 'shape-invalid' }
  const notes: CalendarDayNote[] = []
  let dropped = 0
  for (const raw of rows) {
    const row = objectOf(raw)
    if (row === undefined) return { state: 'shape-invalid' }
    const day = textOf(row.date)
    const name = textOf(row.name)
    const holidayKey = textOf(row.holiday_key)
    const scope = textOf(row.scope)
    const subdivisions = row.subdivision_codes
    if (day === undefined || name === undefined || holidayKey === undefined || scope === undefined) {
      return { state: 'shape-invalid' }
    }
    if (!calendarDayNotePolicy.dayPattern.test(day) || name.length > calendarDayNotePolicy.maximumNameChars) {
      return { state: 'shape-invalid' }
    }
    if (subdivisions !== undefined && (!Array.isArray(subdivisions) ||
      !subdivisions.every((code) => typeof code === 'string'))) return { state: 'shape-invalid' }
    // 闭集外 / 不是联邦口径 / 带分会区 / 不是这一年：这一行不进表，但必须被数出来。
    if (!narwhalHolidaysPolicy.holidayScopes.includes(scope) || scope !== narwhalHolidaysPolicy.countryScope) {
      dropped += 1
      continue
    }
    if (Array.isArray(subdivisions) && subdivisions.length > 0) { dropped += 1; continue }
    if (!day.startsWith(`${input.year}-`)) { dropped += 1; continue }
    notes.push(Object.freeze({
      day, scopeKind: 'country' as const, scopeCode: narwhalHolidaysPolicy.country, noteKind: 'holiday' as const,
      holidayKey, holidayName: name, observedAt: input.observedAt
    }))
  }
  return { state: 'ok', result: Object.freeze({ notes: Object.freeze(notes), rows: rows.length, dropped, ruleFilledTimes: 0 }) }
}

export function parseNarwhalExchangeClosures(body: unknown, input: Readonly<{ year: number; observedAt: string }>): NarwhalDayNotesParse {
  if (!canonicalInstant(input.observedAt)) return { state: 'shape-invalid' }
  const root = objectOf(body)
  if (root === undefined) return { state: 'shape-invalid' }
  // 要的是 XNYS：回来的是别的交易所，整批不可信（`/closures/DERB` 是 404，不是空表）。
  if (root.mic !== narwhalHolidaysPolicy.exchange) return { state: 'shape-invalid' }
  const rows = arrayOf(root.closures)
  if (rows === undefined) return { state: 'shape-invalid' }
  const notes: CalendarDayNote[] = []
  let dropped = 0
  let ruleFilledTimes = 0
  for (const raw of rows) {
    const row = objectOf(raw)
    if (row === undefined) return { state: 'shape-invalid' }
    const day = textOf(row.date)
    const dayType = textOf(row.day_type)
    const status = textOf(row.status)
    if (day === undefined || dayType === undefined || status === undefined) return { state: 'shape-invalid' }
    if (!calendarDayNotePolicy.dayPattern.test(day)) return { state: 'shape-invalid' }
    const holidayKey = optionalText(row.holiday_key)
    const holidayName = optionalText(row.name)
    if (holidayKey === false || holidayName === false) return { state: 'shape-invalid' }
    if (holidayName !== undefined && holidayName.length > calendarDayNotePolicy.maximumNameChars) {
      return { state: 'shape-invalid' }
    }
    const closesAt = optionalLocalTime(row.closes_at)
    const opensAt = optionalLocalTime(row.opens_at)
    if (closesAt === null || opensAt === null) return { state: 'shape-invalid' }
    // 闭集外 / 未确认 / 不是这一年：丢弃并计数（源加了新 `day_type` 也绝不悄悄当成 `full`）。
    if (!narwhalHolidaysPolicy.dayTypes.includes(dayType) ||
      !narwhalHolidaysPolicy.statuses.includes(status) || !day.startsWith(`${input.year}-`)) {
      dropped += 1
      continue
    }
    // 名字与键**三种 note 都要带**（`full` / `early_close` / `late_open`）：源每一行都给了，
    // 以前只有 `/holidays` 那一路写进 `holidayName`，交易所这半边到读侧就没名字了。
    const shared = { day, scopeKind: 'exchange' as const, scopeCode: narwhalHolidaysPolicy.exchange,
      dayType, status: status as CalendarDayNoteStatus, observedAt: input.observedAt,
      ...(holidayKey === undefined ? {} : { holidayKey }),
      ...(holidayName === undefined ? {} : { holidayName }) }
    if (dayType === 'full') {
      notes.push(Object.freeze({ ...shared, noteKind: 'closed' as const }))
      continue
    }
    if (dayType === 'early_close') {
      // 早收是**交易日**：`early-close` 独立一类，不是 `closed`。
      if (closesAt === undefined) ruleFilledTimes += 1
      notes.push(Object.freeze({ ...shared, noteKind: 'early-close' as const,
        closeLocal: closesAt ?? narwhalHolidaysPolicy.sessionTimesLocal.earlyClose }))
      continue
    }
    // `late_open`：收盘不变，只记开盘；源没给开盘时刻就留空，主句只写「开市延后」。
    notes.push(Object.freeze({ ...shared, noteKind: 'late-open' as const,
      ...(opensAt === undefined ? {} : { openLocal: opensAt }) }))
  }
  return { state: 'ok', result: Object.freeze({ notes: Object.freeze(notes), rows: rows.length, dropped, ruleFilledTimes }) }
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function arrayOf(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * 可选字符串：缺席是 `undefined`，出现了但不是字符串就是 `false`（＝形状不认识）。
 *
 * **空串与纯空白等同缺席**（Chief 2026-11-26）：名字这一列没有值就是没有值——当成形状变化
 * 整批拒收，等于让源多给一个空格就把整年的休市表打掉；而把它当名字存下来，读侧就会印出
 * 「休市（）」。所以判空之后返回**原值**（源给了什么就存什么，不做 trim 改写）。
 */
function optionalText(value: unknown): string | undefined | false {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return false
  return value.trim() === '' ? undefined : value
}

/** 可选当地时刻：缺席是 `undefined`，给了但不合 `HH:MM` 就是 `null`（＝形状不认识）。 */
function optionalLocalTime(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined
  return typeof value === 'string' && calendarDayNotePolicy.localTimePattern.test(value) ? value : null
}

function canonicalInstant(value: string): boolean {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}
