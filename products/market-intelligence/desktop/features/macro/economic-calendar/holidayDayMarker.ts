import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 一天的休市标记：**主句一条、ⓘ 一到两段**（R47 文案键定稿表 v6 + 界面设计四条）。
 *
 * 四条硬判据都在这里、也只有一处：
 * 1. **优先级**：休市 > 半日市 / 延后开市 > 联邦假日，一天只出一条主句；同一天两类都成立时
 *    主句取休市、假日名进 ⓘ（`note.merged`）——绝不把两件事拼进一句，也不并排两条主句。
 * 2. **源没给时刻就不出时刻**：`earlyClose` / `lateOpen` 用不带时刻的键，参数为空；
 *    这里**没有任何默认时刻**（`09:30` / 常规开盘 / `{time}` 占位都不存在）。
 * 3. `{dayType}` 是**闭集词**（另一个键），不是源里的码：未知码一律 `dayType.generic`，
 *    绝不把 `full` 这类码印给读者。
 * 4. **ⓘ 的拼法固定**：假日子句 + `note.join` + 交易所句（`note.marketOpen` /
 *    `note.earlyClose` / `note.lateOpen`），假日在前。连接符也是键，渲染处照 `noteJoinKey`
 *    取句子来连，**不许自己写标点**。两个假日子句都是中性的（不说开/关），那天开不开只由
 *    交易所句说；假日名读不到时换成不带 `{name}` 的 `note.holidayNoName`——「这天是假日」
 *    这个事实不能丢。**没有假日那一句时**（半日市 / 延后开市独占一段），交易所句改取大写版
 *    `note.earlyCloseAlone` / `note.lateOpenAlone`（判据 14：与小写版只差首字母，中文完全一致）。
 *
 * `markersOff` **不是日标记**：源被读者关掉时每天都会命中，按天画就是一个月三十条噪音。
 * 它由 `holidayMarkersOffCopy()` 单独给出，挂在视图一级。
 */
export const holidayCopyBase = 'pages.intelligence.portal.calendar.holiday'

const key = (suffix: string): string => `${holidayCopyBase}.${suffix}`

export type HolidayMarkerParams = Readonly<Record<string, string>>

/** ⓘ 的一段：一个键 + 它自己的占位（目前只有 `{name}` / `{time}`，都是源给的值）。 */
export type HolidayNoteSegment = Readonly<{
  key: string
  params?: HolidayMarkerParams
}>

export type HolidayDayMarker = Readonly<{
  /** 主句键；一天只这一条。 */
  mainKey: string
  /** 主句占位：**只有源给的值**（目前只有 `{time}`，交易所当地 `HH:MM`，原样印）。 */
  mainParams: HolidayMarkerParams
  /** ⓘ 的各段，按顺序渲染；没有合适的键时缺席（宁可不写，也不拼一句假话）。 */
  noteSegments?: readonly HolidayNoteSegment[]
  /** 段间连接符的键；有段落就一定有（一段时用不上，只为让渲染处不必分叉）。 */
  noteJoinKey?: string
  /**
   * `{dayType}` 的**取值键**：由渲染处解析成闭集里的词再填。
   * 不在这里塞词，是因为文案表是文案的唯一出处。
   */
  noteDayTypeKey?: string
}>

const noteJoinKey = key('note.join')

function notes(...segments: readonly HolidayNoteSegment[]): Readonly<{
  noteSegments: readonly HolidayNoteSegment[]
  noteJoinKey: string
}> {
  return Object.freeze({ noteSegments: Object.freeze(segments), noteJoinKey })
}

/**
 * 假日那一句：中性子句，只说「是哪一天」，**不碰开市/休市**。
 * 源没给名字（空串）时换成不带 `{name}` 的 `note.holidayNoName`——不写「未知假日」，
 * 也不降级成「休市」（那会把半日市说成休市），但「这天是假日」这个事实留着。
 */
/**
 * 交易所那一句：跟在连接符后面用**小写版**，独占一段用 `*Alone` **大写版**
 * （两把键除首字母大小写外逐字相同，中文完全一致——判据 14）。
 * 这里只选键，绝不改字：文案表是读者看到的那句话的唯一出处。
 */
function exchangeSegment(
  holiday: HolidayNoteSegment | undefined,
  joinedKey: 'note.earlyClose' | 'note.lateOpen',
  params: HolidayMarkerParams
): HolidayNoteSegment {
  if (holiday !== undefined) return { key: key(joinedKey), params }
  const aloneKey = joinedKey === 'note.earlyClose' ? 'note.earlyCloseAlone' : 'note.lateOpenAlone'
  return { key: key(aloneKey), params }
}

function holidaySegment(note: MarketCalendarDayNote): HolidayNoteSegment | undefined {
  if (note.holiday === undefined) return undefined
  const name = note.holiday.name.trim()
  return name === ''
    ? Object.freeze({ key: key('note.holidayNoName'), params: {} })
    : Object.freeze({ key: key('note.holiday'), params: Object.freeze({ name }) })
}

/** 半日市 / 延后开市 / 休市 → 一天一条主句；没有交易所事件时才是联邦假日。 */
export function holidayDayMarker(note: MarketCalendarDayNote | undefined): HolidayDayMarker | undefined {
  if (note === undefined) return undefined
  if (note.closed !== undefined) {
    const noteDayTypeKey = holidayDayTypeKey(note.closed.dayType)
    return note.holiday === undefined
      ? Object.freeze({
        mainKey: key('closed'), mainParams: Object.freeze({}),
        ...notes({ key: key('note.closed'), params: {} }), noteDayTypeKey
      })
      : Object.freeze({
        mainKey: key('closed'), mainParams: Object.freeze({}),
        ...notes({ key: key('note.merged'), params: { name: note.holiday.name } }), noteDayTypeKey
      })
  }
  const holiday = holidaySegment(note)
  if (note.earlyClose !== undefined) {
    const time = note.earlyClose.closeLocal
    // 源没给时刻：主句用不带时刻的键，参数为空——不许补一个默认收盘时间。
    // ⓘ 里只剩得下假日那一句时也要留：那天是假日这件事本身仍然成立。
    if (time === undefined) {
      return Object.freeze({
        mainKey: key('earlyClose'), mainParams: Object.freeze({}),
        ...(holiday === undefined ? {} : notes(holiday))
      })
    }
    // ⓘ 里写明「交易所当地时间」：主句不换算读者时区，这一句是配套，缺它就是歧义。
    const exchange = exchangeSegment(holiday, 'note.earlyClose', { time })
    return Object.freeze({
      mainKey: key('earlyCloseAt'), mainParams: Object.freeze({ time }),
      ...notes(...(holiday === undefined ? [exchange] : [holiday, exchange]))
    })
  }
  if (note.lateOpen !== undefined) {
    const time = note.lateOpen.openLocal
    // 显式标注：三元表达式里 `{}` 会被推成 `{ time?: undefined }`，不满足「只有字符串参数」的形状。
    const mainParams: HolidayMarkerParams = time === undefined ? {} : { time }
    // 这句 ⓘ 不带占位：没有时刻时它照样成立（并写明是交易所当地时间）。
    const exchange = exchangeSegment(holiday, 'note.lateOpen', {})
    return Object.freeze({
      mainKey: key(time === undefined ? 'lateOpen' : 'lateOpenAt'),
      mainParams,
      ...notes(...(holiday === undefined ? [exchange] : [holiday, exchange]))
    })
  }
  if (holiday !== undefined) {
    return Object.freeze({
      mainKey: key('holidayOpen'), mainParams: Object.freeze({}),
      ...notes(holiday, { key: key('note.marketOpen'), params: {} })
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
  return Object.freeze({
    mainKey: key('unreadable'), mainParams: Object.freeze({}),
    ...notes({ key: key('note.unreadable'), params: {} })
  })
}

/**
 * 源被读者关掉：**视图级一句、只出现一次**，不生成任何日标记。
 * 它与读不到是两件事、两句话；把它画在每天上就是 28–31 条重复噪音。
 */
export function holidayMarkersOffCopy(): Readonly<{ labelKey: string; noteKey: string }> {
  return Object.freeze({ labelKey: key('markersOff'), noteKey: key('markersOffNote') })
}
