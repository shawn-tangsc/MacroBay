import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 一天的休市标记：**主句一条、ⓘ 一到两段**（R47 文案键定稿表 v8 + 界面设计四条）。
 *
 * 五条硬判据都在这里、也只有一处：
 * 1. **优先级**：休市 > 半日市 / 延后开市 > 联邦假日，一天只出一条主句；同一天两类都成立时
 *    主句取休市、假日名进 ⓘ（`note.merged`）——绝不把两件事拼进一句。
 * 2. **源没给时刻就不出时刻**：`earlyClose` / `lateOpen` 用不带时刻的键，参数为空；
 *    这里**没有任何默认时刻**（`09:30` / 常规开盘 / `{time}` 占位都不存在）。
 *    半日市连收盘时刻都没有时，**整条 ⓘ 一起不出现**——那天同时是联邦假日，假日名也一起丢掉：
 *    宁可不出现，也不印一个没有句号收尾的半句，更不许用「未知假日」顶。
 * 3. `{dayType}` 是**闭集词**（另一个键），不是源里的码：未知码一律 `dayType.generic`，
 *    绝不把 `full` 这类码印给读者。
 * 4. **ⓘ 的拼法固定**：假日子句 + `note.join` + 交易所句（`note.marketOpen` /
 *    `note.earlyClose` / `note.lateOpen`）。`note.join` 是**句号**（zh「。」/ en ". "），
 *    所以两句各自大写起句、各自以句号收尾；渲染处照 `noteJoinKey` 取句子来连，
 *    **不许自己写标点，也不许自己转大小写**。
 * 5. **一句话一个键**：同一句话在「连接符后」与「独占一段」两种位置必须是同一个键——
 *    没有 `*Alone` 那套大小写变体（v7 已作废），多存一把就是红。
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
function holidaySegment(note: MarketCalendarDayNote): HolidayNoteSegment | undefined {
  if (note.holiday === undefined) return undefined
  const name = note.holiday.name.trim()
  return name === ''
    ? Object.freeze({ key: key('note.holidayNoName'), params: {} })
    : Object.freeze({ key: key('note.holiday'), params: Object.freeze({ name }) })
}

/**
 * 源给的钟点：**缺失与空串是同一种事**（都等于「这次没给时刻」）。
 * 只判 `undefined` 会让空串一路走进 `{time}`，印出「美股半日市 ·  收盘」这种半句。
 */
function clockOf(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? undefined : trimmed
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
    const time = clockOf(note.earlyClose.closeLocal)
    // 源没给时刻（缺失或空串）：主句用不带时刻的键，参数为空——不许补一个默认收盘时间。
    // ⓘ 也跟着整条不出现：没有时刻的交易所句会变成一个没有句号收尾的半句，
    // 那天的假日名也一起不显示（宁可不出现，也不印半句）。
    if (time === undefined) {
      return Object.freeze({ mainKey: key('earlyClose'), mainParams: Object.freeze({}) })
    }
    // ⓘ 里写明「交易所当地时间」：主句不换算读者时区，这一句是配套，缺它就是歧义。
    const exchange: HolidayNoteSegment = { key: key('note.earlyClose'), params: { time } }
    return Object.freeze({
      mainKey: key('earlyCloseAt'), mainParams: Object.freeze({ time }),
      ...notes(...(holiday === undefined ? [exchange] : [holiday, exchange]))
    })
  }
  if (note.lateOpen !== undefined) {
    const time = clockOf(note.lateOpen.openLocal)
    // 同上：没有时刻（缺失或空串）时主句取无时刻版本，**整条 ⓘ 不出现**——它的价值就是
    // 「延后的那个钟点 + 交易所当地时间」，没有钟点就没有要解释的东西。
    if (time === undefined) {
      return Object.freeze({ mainKey: key('lateOpen'), mainParams: Object.freeze({}) })
    }
    const exchange: HolidayNoteSegment = { key: key('note.lateOpen'), params: {} }
    return Object.freeze({
      mainKey: key('lateOpenAt'), mainParams: Object.freeze({ time }),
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

/**
 * 月格日期行上的**短词**（`pages.intelligence.portal.calendar.cell` 那四格）。
 *
 * **优先级不在这里再写一份**：先走 `holidayDayMarker` 那一次判定（休市 > 半日市 / 延后开市 >
 * 联邦假日），再把它的主句键折成四格之一。照抄一遍 `if (closed) … else if (earlyClose) …`
 * 就是同一条规则两个实现——将来改一处、另一处照旧，月格和当日列表会各说一套。
 *
 * 返回的是四格里的**字段名**，不是句子：句子由文案表按语言给。
 */
export type HolidayCellWord = 'closed' | 'earlyClose' | 'lateOpen' | 'holidayOpen'

export function holidayCellWord(note: MarketCalendarDayNote): HolidayCellWord {
  const main = holidayDayMarker(note)?.mainKey
  if (main === key('closed')) return 'closed'
  if (main === key('earlyClose') || main === key('earlyCloseAt')) return 'earlyClose'
  if (main === key('lateOpen') || main === key('lateOpenAt')) return 'lateOpen'
  // 走到这里是「联邦假日」那一支；`holidayDayMarker` 只有这四类主句。
  return 'holidayOpen'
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
