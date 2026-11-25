import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 一天的休市标记：**主句一条、ⓘ 一段**（R47 文案键定稿表 + 界面设计四条）。
 *
 * 三条硬判据都在这里、也只有一处：
 * 1. **优先级**：休市 > 半日市 / 延后开市 > 联邦假日，一天只出一条主句；同一天两类都成立时
 *    主句取休市、假日名进 ⓘ（`note.merged`）——绝不把两件事拼进一句，也不并排两条主句。
 * 2. **源没给时刻就不出时刻**：`earlyClose` / `lateOpen` 用不带时刻的键，参数为空；
 *    这里**没有任何默认时刻**（`09:30` / 常规开盘 / `{time}` 占位都不存在）。
 * 3. `{dayType}` 是**闭集词**（另一个键），不是源里的码：未知码一律 `dayType.generic`，
 *    绝不把 `full` 这类码印给读者。
 *
 * `markersOff` **不是日标记**：源被读者关掉时每天都会命中，按天画就是一个月三十条噪音。
 * 它由 `holidayMarkersOffCopy()` 单独给出，挂在视图一级。
 */
export const holidayCopyBase = 'pages.intelligence.portal.calendar.holiday'

const key = (suffix: string): string => `${holidayCopyBase}.${suffix}`

export type HolidayMarkerParams = Readonly<Record<string, string>>

export type HolidayDayMarker = Readonly<{
  /** 主句键；一天只这一条。 */
  mainKey: string
  /** 主句占位：**只有源给的值**（目前只有 `{time}`，交易所当地 `HH:MM`，原样印）。 */
  mainParams: HolidayMarkerParams
  /** ⓘ 的那一段；没有合适的键时缺席（宁可不写，也不拼一句假话）。 */
  noteKey?: string
  noteParams?: HolidayMarkerParams
  /**
   * `{dayType}` 的**取值键**：由渲染处解析成闭集里的词再填。
   * 不在这里塞词，是因为文案表是文案的唯一出处。
   */
  noteDayTypeKey?: string
}>

/** 半日市 / 延后开市 / 休市 → 一天一条主句；没有交易所事件时才是联邦假日。 */
export function holidayDayMarker(note: MarketCalendarDayNote | undefined): HolidayDayMarker | undefined {
  if (note === undefined) return undefined
  if (note.closed !== undefined) {
    const noteDayTypeKey = holidayDayTypeKey(note.closed.dayType)
    return note.holiday === undefined
      ? Object.freeze({ mainKey: key('closed'), mainParams: {}, noteKey: key('note.closed'), noteParams: {}, noteDayTypeKey })
      : Object.freeze({
        mainKey: key('closed'), mainParams: {},
        noteKey: key('note.merged'), noteParams: { name: note.holiday.name }, noteDayTypeKey
      })
  }
  if (note.earlyClose !== undefined) {
    const time = note.earlyClose.closeLocal
    // 源没给时刻：主句用不带时刻的键，参数为空——不许补一个默认收盘时间。
    if (time === undefined) return Object.freeze({ mainKey: key('earlyClose'), mainParams: {} })
    return Object.freeze({
      mainKey: key('earlyCloseAt'), mainParams: { time },
      // ⓘ 里写明「交易所当地时间」：主句不换算读者时区，这一句是配套，缺它就是歧义。
      noteKey: key('note.earlyClose'), noteParams: { time }
    })
  }
  if (note.lateOpen !== undefined) {
    const time = note.lateOpen.openLocal
    // 显式标注：三元表达式里 `{}` 会被推成 `{ time?: undefined }`，不满足「只有字符串参数」的形状。
    const mainParams: HolidayMarkerParams = time === undefined ? {} : { time }
    return Object.freeze({
      mainKey: key(time === undefined ? 'lateOpen' : 'lateOpenAt'),
      mainParams,
      // 这句 ⓘ 不带占位：没有时刻时它照样成立（并写明是交易所当地时间）。
      noteKey: key('note.lateOpen'), noteParams: {}
    })
  }
  if (note.holiday !== undefined) {
    return Object.freeze({
      mainKey: key('holidayOpen'), mainParams: {},
      noteKey: key('note.holidayOpen'), noteParams: { name: note.holiday.name }
    })
  }
  return undefined
}

/** `day_type` 闭集 → 词键：`full` 就是「假日」；其余/未知一律「休市」，绝不印码。 */
export function holidayDayTypeKey(dayType: string | undefined): string {
  return dayType === 'full' ? key('dayType.holiday') : key('dayType.generic')
}

/** 读不到：源开着但这一年没拉到。**按天**出现（与「被读者关掉」分开）。 */
export function holidayUnreadableMarker(): HolidayDayMarker {
  return Object.freeze({ mainKey: key('unreadable'), mainParams: {}, noteKey: key('note.unreadable'), noteParams: {} })
}

/**
 * 源被读者关掉：**视图级一句、只出现一次**，不生成任何日标记。
 * 它与读不到是两件事、两句话；把它画在每天上就是 28–31 条重复噪音。
 */
export function holidayMarkersOffCopy(): Readonly<{ labelKey: string; noteKey: string }> {
  return Object.freeze({ labelKey: key('markersOff'), noteKey: key('markersOffNote') })
}
