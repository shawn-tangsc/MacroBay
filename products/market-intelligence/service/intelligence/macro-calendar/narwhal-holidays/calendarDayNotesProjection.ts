import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'
import type { CalendarDayNote } from './calendarDayNotesModel'

/**
 * 表里的行 → 页面字段（R47 §5.2）。**唯一一处**映射，读侧与测试都走它。
 *
 * 三条规则：
 * 1. **只画美国口径**：`scope_code` 不是 `USA`/`XNYS` 的行丢掉并计数——把别的辖区套上美国文案，
 *    就是 PRD 判据 5/10 明令禁止的那类错。
 * 2. **一天一条**：源数据自相矛盾时（同一天 `closed` 与 `early-close` 并存）以 `closed` 为主，
 *    另一条丢弃并计数，不画两条。
 * 3. **`provisional` 不画**：它还没被交易所确认，画出来就是拿「大概是」冒充「是」。
 * 4. **两个假日名并列、不合并**：联邦的进 `holiday`，交易所给的进 `exchangeHoliday`。同一天两个都在
 *    （11-26 / 07-03 / 12-25）就都留着——哪一句上屏由渲染处按「联邦优先」判一次（Chief 2026-11-26）；
 *    在这里先丢掉一个，读者就无从知道这一天还有另一种叫法。
 * 5. **三种交易所标记的优先级是 `closed` > `earlyClose` > `lateOpen`**，三对都要成立：`closed` 出现时
 *    删掉另外两个并各计一次 `dropped`；`earlyClose` 出现时删掉 `lateOpen` 并计数；`lateOpen` 只在
 *    两者都不在时落下。**名字跟着最终赢的那一支走**（每一支里调 `attachName`，不在 if 链尾统一挂，
 *    否则后到的行会覆盖名字）。依据是**显示层早就这么判**（`holidayDayMarker` 的顺序就是
 *    closed → earlyClose → lateOpen），投影只是跟上它，不另立「谁更强」的理由。
 */
export function calendarDayNotesToPageNotes(
  notes: readonly CalendarDayNote[],
  month: string
): Readonly<{ notes: readonly MarketCalendarDayNote[]; dropped: number }> {
  const byDay = new Map<string, {
    day: string
    closed?: Readonly<{ exchange: 'XNYS'; dayType?: string }>
    earlyClose?: Readonly<{ exchange: 'XNYS'; closeLocal: string; dayType?: string }>
    lateOpen?: Readonly<{ exchange: 'XNYS'; openLocal?: string; dayType?: string }>
    holiday?: Readonly<{ scope: 'USA'; name: string; key: string }>
    exchangeHoliday?: Readonly<{ exchange: 'XNYS'; name: string; key: string }>
  }>()
  let dropped = 0
  for (const note of notes) {
    if (!note.day.startsWith(`${month}-`)) { dropped += 1; continue }
    // `status` 缺席只可能是假日行（源不给状态）；休市/半日市/延后开市一律要 confirmed。
    if (note.noteKind !== 'holiday' && note.status !== undefined && note.status !== 'confirmed') { dropped += 1; continue }
    if (note.status === 'provisional') { dropped += 1; continue }
    const entry = byDay.get(note.day) ?? { day: note.day }
    if (note.scopeKind === 'exchange' && note.scopeCode === 'XNYS') {
      // **名字在「赢下来的那一支」里写，不在 if 链之后统一写**：挂在链尾意味着「后到的那一行
      // 总是覆盖名字」，而 `closed` 之后还有 `late-open` 要经过（行序是 note_kind 字典序），
      // 主句明明说「美股休市」、名字却来自被顶掉的延后开市行。写成结构保证，就不靠行序。
      const name = note.holidayName === undefined || note.holidayKey === undefined
        ? undefined
        : Object.freeze({ exchange: 'XNYS' as const, name: note.holidayName, key: note.holidayKey })
      const attachName = (): void => {
        if (name === undefined) delete entry.exchangeHoliday
        else entry.exchangeHoliday = name
      }
      if (note.noteKind === 'closed') {
        // `closed` 赢过 `early-close` 与 `late-open`：一天关着就不可能是半日市、也不可能延后开市。
        // 两个都要删、都要计数——只删一个会让这一天带着两个标记出门（投影的口径是「一天一条」）。
        if (entry.earlyClose !== undefined) dropped += 1
        if (entry.lateOpen !== undefined) dropped += 1
        entry.closed = Object.freeze({ exchange: 'XNYS' as const, ...(note.dayType === undefined ? {} : { dayType: note.dayType }) })
        delete entry.earlyClose
        delete entry.lateOpen
        attachName()
      } else if (note.noteKind === 'early-close') {
        if (entry.closed !== undefined) { dropped += 1; continue }
        if (note.closeLocal === undefined) { dropped += 1; continue }
        // 半日市赢过延后开市，依据是**显示层早就这么判**（`holidayDayMarker` 的顺序是
        // closed → earlyClose → lateOpen），投影只是跟上它，不另立一条理由。
        // 这里连 `lateOpen` 一起清，才算**真不靠行序**：今天靠 `note_kind` 字典序让 `late-open`
        // 总在后面到，可注释承诺的是「与顺序无关」，那就得对称。
        if (entry.lateOpen !== undefined) dropped += 1
        delete entry.lateOpen
        entry.earlyClose = Object.freeze({ exchange: 'XNYS' as const, closeLocal: note.closeLocal,
          ...(note.dayType === undefined ? {} : { dayType: note.dayType }) })
        attachName()
      } else if (note.noteKind === 'late-open') {
        // 休市或半日市已经赢下这一天时，延后开市这一行丢弃并计数，名字也不挂（`attachName` 不执行）。
        if (entry.closed !== undefined || entry.earlyClose !== undefined) { dropped += 1; continue }
        entry.lateOpen = Object.freeze({ exchange: 'XNYS' as const,
          ...(note.openLocal === undefined ? {} : { openLocal: note.openLocal }),
          ...(note.dayType === undefined ? {} : { dayType: note.dayType }) })
        attachName()
      } else {
        // `holiday` 出现在交易所口径下是错行：不猜，丢弃。
        dropped += 1
        continue
      }
    } else if (note.scopeKind === 'country' && note.scopeCode === 'USA' && note.noteKind === 'holiday') {
      if (note.holidayName === undefined || note.holidayKey === undefined) { dropped += 1; continue }
      entry.holiday = Object.freeze({ scope: 'USA' as const, name: note.holidayName, key: note.holidayKey })
    } else {
      dropped += 1
      continue
    }
    byDay.set(note.day, entry)
  }
  const projected = [...byDay.values()]
    .sort((left, right) => left.day.localeCompare(right.day))
    .map((entry) => Object.freeze(entry) as MarketCalendarDayNote)
  return Object.freeze({ notes: Object.freeze(projected), dropped })
}
