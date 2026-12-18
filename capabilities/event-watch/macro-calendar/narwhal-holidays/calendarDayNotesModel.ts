/**
 * 「那一天是什么状态」的模型：**按天一行**，与事件行（`mi_macro_calendar_revisions`）无关（R47 §0）。
 *
 * 四个 `note_kind` 是闭集，各自是独立的事实：
 * - `closed`：交易所全天休市；
 * - `holiday`：法定假日（**不代表交易所休市**，哥伦布日就是反例）；
 * - `early-close`：半日市，它是**交易日**，只是提前收盘；
 * - `late-open`：延后开市，收盘不变。
 *
 * 读侧按「休市 > 半日市 / 延后开市 > 联邦假日」合成一条主句，其余进 ⓘ——但那是一次判断，
 * 不是存储的第五种形态。
 */
export const calendarDayNotePolicy = Object.freeze({
  /** 闭集：改这里就得补齐写侧映射与读侧四个分支。 */
  kinds: ['closed', 'holiday', 'early-close', 'late-open'] as const,
  scopeKinds: ['exchange', 'country'] as const,
  dayPattern: /^\d{4}-\d{2}-\d{2}$/,
  /** 交易所当地时刻 `HH:MM`（24 小时制）。源给的字符串原样存，以本形状校验。 */
  localTimePattern: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
  maximumNameChars: 200
})

export type CalendarDayNoteKind = (typeof calendarDayNotePolicy.kinds)[number]
export type CalendarDayScopeKind = (typeof calendarDayNotePolicy.scopeKinds)[number]
export type CalendarDayNoteStatus = 'confirmed' | 'provisional'

export type CalendarDayNote = Readonly<{
  /** 源给的**当地日历日**，原样存（不换成 UTC 日）。 */
  day: string
  scopeKind: CalendarDayScopeKind
  /** `XNYS` / `USA`。 */
  scopeCode: string
  noteKind: CalendarDayNoteKind
  /** 源的稳定键（联邦假日与交易所休市都有）。 */
  holidayKey?: string
  /** 源给的名称；ⓘ 里的假日名读它。 */
  holidayName?: string
  /** 交易所给的原值（`full` / `early_close` / `late_open`），只透传、不参与文案。 */
  dayType?: string
  /** 交易所给的原值；`holiday` 没有这个字段（源不给状态）。 */
  status?: CalendarDayNoteStatus
  /** 半日市的当地收盘时刻（源值优先，缺则策略兜底）。 */
  closeLocal?: string
  /** 延后开市的当地开盘时刻；源没给就**留空**，不猜。 */
  openLocal?: string
  /** 拉取这一刻（UTC，规范瞬时）。 */
  observedAt: string
}>
