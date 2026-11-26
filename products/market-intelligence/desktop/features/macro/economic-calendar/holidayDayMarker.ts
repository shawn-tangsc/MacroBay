import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'

/**
 * 一天的休市标记：**主句一条、ⓘ 一到两段**（R47 文案键定稿表 v8 + 界面设计四条）。
 *
 * 六条硬判据都在这里、也只有一处：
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
 * 6. **名字跟着它所属的那一句**（Chief 2026-11-26）：联邦名 trim 后非空就用联邦名，进
 *    `note.holiday` / `note.merged`；联邦名缺席时才用交易所自己给的名字，且只进交易所那一句
 *    （`closedNamed` / `earlyCloseNamed` / `lateOpenNamed`），名字**替掉** `{dayType}`。
 *    两个名字都在的那天只印第一个，两句永不同时带名。只判「有没有」、**不比对字符串**——
 *    7-03 联邦 `Independence Day`、交易所 `Independence Day (observed)`，一比对就得写
 *    「去后缀再比」这种猜测规则。判定也只有这一处，卡片与抽屉不许再判一次。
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

/**
 * 这一天的名字：**联邦名优先，联邦名缺席时才用交易所自己的名字**（Chief 2026-11-26）。
 *
 * 只判「有没有」、**不比对两个字符串**：7-03 联邦叫 `Independence Day`、交易所叫
 * `Independence Day (observed)`，一比对就得写「去掉后缀再比」这种靠猜的规则，而两个名字
 * 恰好相同也只是巧合。空串与全空白都算缺席——那样会印出「休市（）」。
 */
function federalHolidayName(note: MarketCalendarDayNote): string | undefined {
  const name = note.holiday?.name.trim() ?? ''
  return name === '' ? undefined : name
}

function exchangeHolidayName(note: MarketCalendarDayNote): string | undefined {
  const name = note.exchangeHoliday?.name.trim() ?? ''
  return name === '' ? undefined : name
}

/**
 * 月格顶部那一行的**名字**（用户 2026-11-27 定，界面设计出形态）。
 *
 * 取值只有这一处：复用上面那两个名字判定（联邦优先、trim 后非空才算、不比对两个字符串），
 * **界面层不许再判一次**——同一个名字在月格与当日列表里是两套优先级，读者就会看到同一天两个说法。
 *
 * 返回的是源串本身（只 trim，不翻译、不转大小写）；两边都没有名字时返回 `undefined`，
 * 调用方据此**整行不渲染**（不空行、不占位、不写「未知」）。
 */
export function holidayCellName(note: MarketCalendarDayNote): string | undefined {
  return federalHolidayName(note) ?? exchangeHolidayName(note)
}

/**
 * ⓘ 里「交易所那一句」：名字在场时用带名字的键（名字**替掉** `{dayType}`，不并排写两个），
 * 缺席时用原来的键。返回 `usesDayType` 是给调用方判「还要不要交 `dayType` 键」用的——
 * 带名字的句子没有那个占位，多交一把就是悬空参数。
 */
function exchangeSegment(
  unnamedKey: string,
  namedKey: string,
  params: HolidayMarkerParams,
  exchangeName: string | undefined
): Readonly<{ segment: HolidayNoteSegment; usesDayType: boolean }> {
  return exchangeName === undefined
    ? Object.freeze({ segment: Object.freeze({ key: key(unnamedKey), params }), usesDayType: true })
    : Object.freeze({ segment: Object.freeze({ key: key(namedKey), params: Object.freeze({ ...params, name: exchangeName }) }), usesDayType: false })
}

/** 半日市 / 延后开市 / 休市 → 一天一条主句；没有交易所事件时才是联邦假日。 */
export function holidayDayMarker(note: MarketCalendarDayNote | undefined): HolidayDayMarker | undefined {
  if (note === undefined) return undefined
  if (note.closed !== undefined) {
    const federal = federalHolidayName(note)
    // 联邦名在场：走原来那句「联邦假日 + 休市」，交易所那一路的名字一个都不加（一天只印一个名字）。
    if (federal !== undefined) {
      return Object.freeze({
        mainKey: key('closed'), mainParams: Object.freeze({}),
        ...notes({ key: key('note.merged'), params: { name: federal } }),
        noteDayTypeKey: holidayDayTypeKey(note.closed.dayType)
      })
    }
    // 联邦名缺席（或压根不是联邦假日）：交易所自己的名字顶上，歇的是交易所那一天。
    const exchange = exchangeSegment('note.closed', 'note.closedNamed', {}, exchangeHolidayName(note))
    // 联邦假日还在、只是名字是空的：假日子句降级成不带名字的 `holidayNoName`（不出空冒号），
    // 交易所那一句照旧——两件事各说各的，谁都不替对方下结论。
    const holiday = holidaySegment(note)
    return Object.freeze({
      mainKey: key('closed'), mainParams: Object.freeze({}),
      ...notes(...(holiday === undefined ? [exchange.segment] : [holiday, exchange.segment])),
      ...(exchange.usesDayType ? { noteDayTypeKey: holidayDayTypeKey(note.closed.dayType) } : {})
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
    const exchange = exchangeSegment('note.earlyClose', 'note.earlyCloseNamed', { time },
      federalHolidayName(note) === undefined ? exchangeHolidayName(note) : undefined)
    return Object.freeze({
      mainKey: key('earlyCloseAt'), mainParams: Object.freeze({ time }),
      ...notes(...(holiday === undefined ? [exchange.segment] : [holiday, exchange.segment]))
    })
  }
  if (note.lateOpen !== undefined) {
    const time = clockOf(note.lateOpen.openLocal)
    // 同上：没有时刻（缺失或空串）时主句取无时刻版本，**整条 ⓘ 不出现**——它的价值就是
    // 「延后的那个钟点 + 交易所当地时间」，没有钟点就没有要解释的东西。
    if (time === undefined) {
      return Object.freeze({ mainKey: key('lateOpen'), mainParams: Object.freeze({}) })
    }
    const exchange = exchangeSegment('note.lateOpen', 'note.lateOpenNamed', {},
      federalHolidayName(note) === undefined ? exchangeHolidayName(note) : undefined)
    return Object.freeze({
      mainKey: key('lateOpenAt'), mainParams: Object.freeze({ time }),
      ...notes(...(holiday === undefined ? [exchange.segment] : [holiday, exchange.segment]))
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

export function holidayCellWord(note: MarketCalendarDayNote): HolidayCellWord | undefined {
  const main = holidayDayMarker(note)?.mainKey
  if (main === key('closed')) return 'closed'
  if (main === key('earlyClose') || main === key('earlyCloseAt')) return 'earlyClose'
  if (main === key('lateOpen') || main === key('lateOpenAt')) return 'lateOpen'
  if (main === key('holidayOpen')) return 'holidayOpen'
  // **不认识的标记一个词都不铺**：以前这里兜底成 `holidayOpen`，注释写「只有这四类主句」——
  // 加 `exchangeHoliday` 之后那句不再成立，只带交易所名字的一天会被月格印成「美国联邦假日」。
  // 宁可少一个词，也不把交易所口径说成联邦口径（当日详情那边本来就不画）。
  return undefined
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
