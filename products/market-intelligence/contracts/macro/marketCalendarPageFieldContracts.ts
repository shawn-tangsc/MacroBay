/**
 * 页面可选字段（休市标记 / 期权到期规模）的类型与校验。
 *
 * 从 `marketCalendarQueryContracts` 拆出来只为体积（那一个文件越过 500 行）：**校验逻辑一个字没改**，
 * 只是把要用的原语（`marketExact` / `marketInstant` / `safeArray` / `text`）与政策值作为参数传进来，
 * 这样本模块**不反向 import 主契约**——两个契约文件之间没有循环依赖。
 */
export type MarketCalendarPageFieldPrimitives = Readonly<{
  exact: (value: unknown, required: readonly string[], optional?: readonly string[]) => value is Record<string, unknown>
  instant: (value: unknown) => value is string
  safeArray: <T>(value: unknown, item: (entry: unknown) => entry is T) => value is readonly T[]
  text: (value: unknown) => value is string
  dayNotes: Readonly<{ states: readonly string[]; exchange: string; country: string; localTimePattern: RegExp; maximum: number }>
  optionsExpiry: Readonly<{ states: readonly string[]; maximum: number }>
}>

/**
 * **那一天的状态**（R47 §5.1）：休市不是事件行，所以它不占 `events`、不计事件数、不参与排序。
 *
 * 一天最多一条：同一天既有联邦假日又休市时，存储里是两行，读侧合成一条主句（休市优先），
 * 假日名进 ⓘ。`earlyClose` / `lateOpen` 是必做项（PRD 判据 8/9），不是可选装饰。
 */
export type MarketCalendarDayNote = Readonly<{
  day: string
  closed?: Readonly<{ exchange: 'XNYS'; dayType?: string }>
  earlyClose?: Readonly<{ exchange: 'XNYS'; closeLocal: string; dayType?: string }>
  lateOpen?: Readonly<{ exchange: 'XNYS'; openLocal?: string; dayType?: string }>
  holiday?: Readonly<{ scope: 'USA'; name: string; key: string }>
}>
/**
 * **期权到期的规模**（R46 §5/§6）：一天一条，与 `dayNotes` 同形，卡片与抽屉读同一份。
 *
 * 三条口径写死在形状里，读侧不再各判一次：
 * - **合计只在两条腿都有数时才存在**（`totalNotionalUsd` 缺席＝「未提供」）：
 *   把 BTC 的数填在合计位上比空着更坏，读者会以为是全量。
 * - 单条腿的 `callShare`/`putShare` 是**比例**（0..1，两条之和为 1），来自同一份快照；
 *   没有 OI 时两者一起缺席，不写 0。
 * - `snapshotAt` 是那一份快照的时刻（UTC）；没有快照就没有它——不让读者把旧数当新的。
 */
/** 一条腿：规模 + 那一份 OI 的看涨/看跌占比（两者成对；没有 OI 时一起缺席，不写 0）。 */
export type MarketCalendarOptionsExpiryLeg = Readonly<{ notionalUsd: number; callShare?: number; putShare?: number }>

export type MarketCalendarOptionsExpiry = Readonly<{
  day: string
  state: 'available' | 'not-collected' | 'unreadable' | 'missing-underlying-price'
  snapshotAt?: string
  btc?: MarketCalendarOptionsExpiryLeg
  eth?: MarketCalendarOptionsExpiryLeg
  totalNotionalUsd?: number
  /**
   * **每一档一个数**（PRD §2⑧）：`period` 是源给的档、`scheduledAt` 该档瞬时，`period` 在天内唯一。
   *
   * `notionalUsd` / `callShare` / `putShare` 是**这一档两币合并**的数（详情三档小表用）；
   * `btc` / `eth` 是这一档**按币种拆开**的数——读者点开某一档要看的就是它（一个档里 BTC 与 ETH
   * 各自的规模与看涨看跌，不是把两币加在一起）。两者必须对得上：`notionalUsd = btc + eth`（±1）。
   * 任一腿缺数时这一条不带任何金额（`missing-underlying-price`），绝不拿另一条腿顶。
   * `Σ series.notionalUsd` 与 `totalNotionalUsd` 必须对得上（±1）。
   */
  series?: readonly Readonly<{
    period: string
    scheduledAt: string
    state: 'available' | 'missing-underlying-price'
    notionalUsd?: number
    callShare?: number
    putShare?: number
    btc?: MarketCalendarOptionsExpiryLeg
    eth?: MarketCalendarOptionsExpiryLeg
  }>[]
  /**
   * 「重要到期」三态（R46 §7）：只在 `state === 'available'` 时出现；**缺席 ≠ `uncomputable`**
   * （缺席＝这天规模本身不可用、判据不适用）。`uncomputable` 的唯一来源是「有数、但当轮分母缺/不完整」。
   * 它只决定月格蓝条；当日列表不看它。
   */
  significance?: 'important' | 'not-important' | 'uncomputable'
}>
/**
 * 休市字段的校验（R47 §5.1）：**四类标记的闭集，一天一条，`day` 必须落在查询月内**。
 *
 * 三态与标记是成对的：`available` 之外不许带标记（读不到的那一年不能显示去年的休市），
 * 而 `available` 时标记可以为空（缺行＝那天没有休市）。`earlyClose.closeLocal` 必须是 `HH:MM`，
 * `lateOpen.openLocal` 可以缺——源没给时刻就不许编一个。
 */
export function isDayNotesStateForPage(value: unknown, month: string, primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const page = value as Record<string, unknown>
  const state = page.dayNotesState
  if (state !== undefined && !primitives.dayNotes.states.includes(String(state))) return false
  const notes = page.dayNotes
  if (notes === undefined) return true
  if (!primitives.safeArray(notes, (note) => isMarketCalendarDayNote(note, primitives)) || notes.length > primitives.dayNotes.maximum) return false
  if (!notes.every((note) => note.day.startsWith(`${month}-`))) return false
  const days = new Set(notes.map((note) => note.day))
  if (days.size !== notes.length) return false
  // 读不到 / 源被关：不许带任何标记，否则读者会把上一年的休市当成这一年的。
  if (state !== 'available' && notes.length > 0) return false
  return true
}

/**
 * 期权到期规模的校验：四态闭集、一天一条、落在查询月内、**合计不许在缺腿时出现**。
 * 比例成对出现且和为 1（浮点容差），`snapshotAt` 必须是规范瞬时。
 */
export function isOptionsExpiryForPage(value: unknown, month: string, primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const page = value as Record<string, unknown>
  const entries = page.optionsExpiry
  if (entries === undefined) return true
  if (!primitives.safeArray(entries, (entry) => isMarketCalendarOptionsExpiry(entry, primitives))) return false
  if (entries.length > primitives.optionsExpiry.maximum) return false
  if (!entries.every((entry) => entry.day.startsWith(`${month}-`))) return false
  return new Set(entries.map((entry) => entry.day)).size === entries.length
}

function isMarketCalendarOptionsExpiry(value: unknown, primitives: MarketCalendarPageFieldPrimitives): value is MarketCalendarOptionsExpiry {
  if (!primitives.exact(value, ['day', 'state'], ['snapshotAt', 'btc', 'eth', 'totalNotionalUsd', 'series', 'significance'])) return false
  if (typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day)) return false
  if (!primitives.optionsExpiry.states.includes(String(value.state))) return false
  if (value.snapshotAt !== undefined && !primitives.instant(value.snapshotAt)) return false
  // **有腿 / 有合计就必须有那一份快照的时刻**：数字离开时刻，读者分不清是这一轮还是上一轮。
  if (value.snapshotAt === undefined
    && (value.btc !== undefined || value.eth !== undefined || value.totalNotionalUsd !== undefined)) return false
  const btcOk = value.btc === undefined || isOptionsExpiryLeg(value.btc, primitives)
  const ethOk = value.eth === undefined || isOptionsExpiryLeg(value.eth, primitives)
  if (!btcOk || !ethOk) return false
  if (value.totalNotionalUsd !== undefined && (value.btc === undefined || value.eth === undefined)) return false
  if (value.totalNotionalUsd !== undefined) {
    if (!amount(value.totalNotionalUsd)) return false
    // **合计 = 两腿之和（±1）**：多一个 0、少一条腿，都不许当成「全量」发给读者。
    const btcAmount = (value.btc as Readonly<{ notionalUsd: number }>).notionalUsd
    const ethAmount = (value.eth as Readonly<{ notionalUsd: number }>).notionalUsd
    if (Math.abs(value.totalNotionalUsd - (btcAmount + ethAmount)) > 1) return false
  }
  // `available` 必须真有两条腿与合计；`not-collected` 不许带任何数（那是「还没采」）；
  // `unreadable` / `missing-underlying-price` **可以带一条已知的腿**（详情允许一条有数一条缺），
  // 但**不许带合计**：把一条腿的数说成合计，比空着更坏。
  // **三态只许在 available 出现，且 available 必须出现**（架构师：漏写会静默落成「不重要」）。
  if (value.significance !== undefined) {
    if (!['important', 'not-important', 'uncomputable'].includes(String(value.significance))) return false
    if (value.state !== 'available') return false
  }
  if (value.series !== undefined) {
    if (!isOptionsExpirySeries(value.series, value.totalNotionalUsd, primitives)) return false
  }
  if (value.state === 'available') {
    if (value.significance === undefined) return false
    return value.btc !== undefined && value.eth !== undefined && value.totalNotionalUsd !== undefined
  }
  if (value.totalNotionalUsd !== undefined) return false
  if (value.state === 'not-collected') return value.btc === undefined && value.eth === undefined
  return true
}

/**
 * 每档一个数（`series`）：`period` 天内唯一、按 `scheduledAt` 升序、`available` 必带金额，
 * 且 `Σ notionalUsd` 与当日合计对得上（±1）——没有这条，详情三档与那个合计能各说一套。
 */
function isOptionsExpirySeries(value: unknown, totalNotionalUsd: number | undefined,
  primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (!Array.isArray(value)) return false
  if (!value.every((entry) => isOptionsExpirySeriesEntry(entry, primitives))) return false
  const entries = value as readonly Readonly<{ period: string; scheduledAt: string; notionalUsd?: number }>[]
  if (new Set(entries.map((entry) => entry.period)).size !== entries.length) return false
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index - 1]!.scheduledAt > entries[index]!.scheduledAt) return false
  }
  if (totalNotionalUsd === undefined) return true
  const sum = entries.reduce((total, entry) => total + (entry.notionalUsd ?? 0), 0)
  return Math.abs(sum - totalNotionalUsd) <= 1
}

function isOptionsExpirySeriesEntry(value: unknown, primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (!primitives.exact(value, ['period', 'scheduledAt', 'state'],
    ['notionalUsd', 'callShare', 'putShare', 'btc', 'eth'])) return false
  const entry = value as Record<string, unknown>
  if (typeof entry.period !== 'string' || entry.period.length === 0) return false
  if (!primitives.instant(String(entry.scheduledAt))) return false
  if (entry.state !== 'available' && entry.state !== 'missing-underlying-price') return false
  // 按币种拆开的两条腿（详情点开某一档时要看）：与日级同形、同一套校验。
  if (entry.btc !== undefined && !isOptionsExpiryLeg(entry.btc, primitives)) return false
  if (entry.eth !== undefined && !isOptionsExpiryLeg(entry.eth, primitives)) return false
  if (entry.state === 'missing-underlying-price') {
    // 缺价那一档不带任何金额，也不带腿：拿一条腿的数说成这一档的数更坏。
    return entry.notionalUsd === undefined && entry.btc === undefined && entry.eth === undefined
  }
  if (typeof entry.notionalUsd !== 'number' || !Number.isFinite(entry.notionalUsd)) return false
  // 一档的数 = 两条腿之和（±1）：各说一套就是同一天两个口径。
  if (entry.btc !== undefined && entry.eth !== undefined) {
    const btc = (entry.btc as Readonly<{ notionalUsd: number }>).notionalUsd
    const eth = (entry.eth as Readonly<{ notionalUsd: number }>).notionalUsd
    if (Math.abs((entry.notionalUsd as number) - (btc + eth)) > 1) return false
  }
  return true
}

function isOptionsExpiryLeg(value: unknown, primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (!primitives.exact(value, ['notionalUsd'], ['callShare', 'putShare'])) return false
  if (!amount(value.notionalUsd)) return false
  const hasCall = value.callShare !== undefined
  const hasPut = value.putShare !== undefined
  if (hasCall !== hasPut) return false
  if (!hasCall || !hasPut) return true
  if (!share(value.callShare) || !share(value.putShare)) return false
  return Math.abs((value.callShare as number) + (value.putShare as number) - 1) < 1e-6
}

function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function share(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isMarketCalendarDayNote(value: unknown, primitives: MarketCalendarPageFieldPrimitives): value is MarketCalendarDayNote {
  if (!primitives.exact(value, ['day'], ['closed', 'earlyClose', 'lateOpen', 'holiday'])) return false
  if (typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day)) return false
  const present = ['closed', 'earlyClose', 'lateOpen', 'holiday'].filter((key) => Object.hasOwn(value, key))
  if (present.length === 0) return false
  const exchange = primitives.dayNotes.exchange
  if (Object.hasOwn(value, 'closed')) {
    if (!primitives.exact(value.closed, ['exchange'], ['dayType']) || value.closed.exchange !== exchange) return false
    if (!optionalText(value.closed.dayType)) return false
  }
  if (Object.hasOwn(value, 'earlyClose')) {
    if (!primitives.exact(value.earlyClose, ['exchange', 'closeLocal'], ['dayType'])
      || value.earlyClose.exchange !== exchange) return false
    if (typeof value.earlyClose.closeLocal !== 'string'
      || !primitives.dayNotes.localTimePattern.test(String(value.earlyClose.closeLocal))) return false
    if (!optionalText(value.earlyClose.dayType)) return false
  }
  if (Object.hasOwn(value, 'lateOpen')) {
    if (!primitives.exact(value.lateOpen, ['exchange'], ['openLocal', 'dayType'])
      || value.lateOpen.exchange !== exchange) return false
    if (value.lateOpen.openLocal !== undefined && (typeof value.lateOpen.openLocal !== 'string'
      || !primitives.dayNotes.localTimePattern.test(String(value.lateOpen.openLocal)))) return false
    if (!optionalText(value.lateOpen.dayType)) return false
  }
  if (Object.hasOwn(value, 'holiday')) {
    if (!primitives.exact(value.holiday, ['scope', 'name', 'key'])
      || value.holiday.scope !== primitives.dayNotes.country) return false
    if (!primitives.text(value.holiday.name) || !primitives.text(value.holiday.key)) return false
  }
  return true
}

/** 可缺省的小字符串（`dayType` 是源值原样透传）：缺席是 `undefined`，出现就必须是短文本。 */
function optionalText(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length > 0 && value.length <= 40
    && !/[\u0000-\u001f\u007f]/u.test(value))
}

