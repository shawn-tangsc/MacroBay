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
  /**
   * **交易所给的假日名**（Chief 2026-11-26）：与联邦的 `holiday` **并列、不许合并**。
   *
   * 耶稣受难日只有交易所休市、联邦表里没有这一天；感恩节次日、平安夜是半日市。这些天的名字
   * 只有源里「交易所闭市」那一路有——以前只存了联邦那一路，读者就只看到「休市（假日）」。
   *
   * 两个名字都在的那天（11-26 / 07-03 / 12-25）**两个字段都留**：哪一句上屏由渲染处按
   * 「联邦名字优先」判一次，数据层不替它丢——丢了之后读者就无从知道那一天还有一种叫法。
   * 源没给名字时**这个键不出现**（不是一个空串）。
   */
  exchangeHoliday?: Readonly<{ exchange: 'XNYS'; name: string; key: string }>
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

/**
 * `series` 的一条：**两币都有数**，或**整档没有数**。没有第三种。
 *
 * `notionalUsd` / `callShare` / `putShare` 是这一档两币合并的数（详情三档小表用），
 * `btc` / `eth` 是这一档按币种拆开的腿（点开某一档时读者要看的）。两条腿之和 = `notionalUsd`（±1）。
 *
 * **没有「只有一条腿的一档」这种形状**：`available` 就必须两条腿都在——「拿一条腿当整档」正是
 * 这条契约要挡的；缺一条就是 `missing-underlying-price`，一个数都不带。所以这里不做可选字段：
 * 可选在 available 这一支没有合法取值，还会让读方多出一条「腿缺席时怎么办」的分支。
 *
 * 日级那两条腿仍是**可选**的（允许一条有数一条缺，详情按资产如实出），两层语义不同，不一起收。
 */
export type MarketCalendarOptionsExpirySeriesEntry =
  | Readonly<{
    period: string
    scheduledAt: string
    state: 'available'
    notionalUsd: number
    callShare?: number
    putShare?: number
    btc: MarketCalendarOptionsExpiryLeg
    eth: MarketCalendarOptionsExpiryLeg
  }>
  | Readonly<{ period: string; scheduledAt: string; state: 'missing-underlying-price' }>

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
   * 对账三条：每条的两条腿之和 = 它自己的数（±1）；`Σ series.notionalUsd` 与 `totalNotionalUsd`
   * 对得上（±1）；**逐币种**加起来也对得上当日那两条腿（±1）——读者把三档的 BTC 加起来，
   * 必须正好是上面那个 BTC 数。
   */
  series?: readonly MarketCalendarOptionsExpirySeriesEntry[]
  /**
   * 「重要到期」三态（R46 §7）：只在 `state === 'available'` 时出现；**缺席 ≠ `uncomputable`**
   * （缺席＝这天规模本身不可用、判据不适用）。`uncomputable` 的唯一来源是「有数、但当轮分母缺/不完整」。
   * 它只决定月格蓝条；当日列表不看它。
   */
  significance?: 'important' | 'not-important' | 'uncomputable'
}>
/**
 * 「同一格上另一个数」的形状校验（Chief 2026-12-10 §2.4）。
 *
 * 放在这个文件里只为体积：出口契约主文件顶在门禁基线上（522 行，只许变小），而它的 imports
 * 里已经有这个模块，不新增一行 import。
 *
 * 三条：最多 3 条（与读侧上限一致）、每条都有值、抓取时刻是规范瞬时；域名与网址可以缺
 * （有的页给不出域名），缺了就不画那一段，不写空串。
 */
const webBackfillAlternatesInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function isMarketCalendarWebBackfillAlternatesShape(value: unknown): value is readonly Readonly<{
  value: string; domain?: string; sourceUrl?: string; fetchedAt: string
}>[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 3) return false
  return value.every((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false
    const record = entry as Record<string, unknown>
    const fields = Object.getOwnPropertyNames(record)
    if (!fields.every((field) => field === 'value' || field === 'domain' || field === 'sourceUrl' || field === 'fetchedAt')) return false
    if (typeof record.value !== 'string' || record.value.trim() === '') return false
    if (typeof record.fetchedAt !== 'string' || !webBackfillAlternatesInstant.test(record.fetchedAt)) return false
    if (record.domain !== undefined && (typeof record.domain !== 'string' || record.domain.trim() === '')) return false
    if (record.sourceUrl !== undefined && (typeof record.sourceUrl !== 'string' || record.sourceUrl.trim() === '')) return false
    return true
  })
}

/** 给 `isMarketCalendarEvent` 用的一行判定（导出成函数只为让那一行改动尽可能短）。 */
/**
 * 运行时补录的官网页（Chief 2026-12-10）：必须有 https 地址、域名、核对时刻（规范瞬时）。
 * 缺一样就当没有这一条——不给渲染层一个半截地址。
 */
export function officialSourceOverrideOk(value: Record<string, unknown>): boolean {
  return !Object.hasOwn(value, 'officialSourceOverride') || (() => {
    const override = value.officialSourceOverride
    if (override === null || typeof override !== 'object' || Array.isArray(override)) return false
    const record = override as Record<string, unknown>
    return Object.getOwnPropertyNames(record).every((field) => field === 'url' || field === 'domain' || field === 'verifiedAt') &&
      typeof record.url === 'string' && record.url.startsWith('https://') &&
      typeof record.domain === 'string' && record.domain.trim() !== '' &&
      typeof record.verifiedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(record.verifiedAt)
  })()
}

export function webBackfillAlternatesFieldOk(value: Record<string, unknown>): boolean {
  return !Object.hasOwn(value, 'webBackfillAlternates') ||
    isMarketCalendarWebBackfillAlternatesShape(value.webBackfillAlternates)
}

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
    if (!isOptionsExpirySeries(value.series, value.totalNotionalUsd, value.btc, value.eth, primitives)) return false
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
  dayBtc: unknown, dayEth: unknown, primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (!Array.isArray(value)) return false
  if (!value.every((entry) => isOptionsExpirySeriesEntry(entry, primitives))) return false
  const entries = value as readonly MarketCalendarOptionsExpirySeriesEntry[]
  if (new Set(entries.map((entry) => entry.period)).size !== entries.length) return false
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index - 1]!.scheduledAt > entries[index]!.scheduledAt) return false
  }
  const tiersSum = entries.reduce((total, entry) => total + (entry.state === 'available' ? entry.notionalUsd : 0), 0)
  if (totalNotionalUsd !== undefined && Math.abs(tiersSum - totalNotionalUsd) > 1) return false
  // **逐币种对账**：把各档的 BTC 加起来必须得到当日那个 BTC 数（ETH 同）。只在当日那条腿存在时校验
  // ——它是唯一把「档位小表」与「当日数字块」绑在一起的判据；没有它，读者把三档加起来对不上上面那个数。
  // 缺价那一档不带任何数（上面已经钉住），所以它对这条对账的贡献就是 0。
  const legsMatch = (dayLeg: unknown, side: 'btc' | 'eth'): boolean =>
    dayLeg === undefined || Math.abs(entries.reduce((total, entry) =>
      total + (entry.state === 'available' ? entry[side].notionalUsd : 0), 0)
      - (dayLeg as MarketCalendarOptionsExpiryLeg).notionalUsd) <= 1
  return legsMatch(dayBtc, 'btc') && legsMatch(dayEth, 'eth')
}

/**
 * 一条 `series`，按判别联合的两支各验各的（形状就是类型里那两支，没有第三支）：
 * - `available`：两条腿都在、都合法、这一档的数 = 两腿之和（±1）；
 * - `missing-underlying-price`：**只有** period / scheduledAt / state，一个数都不带。
 */
function isOptionsExpirySeriesEntry(value: unknown, primitives: MarketCalendarPageFieldPrimitives): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const entry = value as Record<string, unknown>
  if (typeof entry.period !== 'string' || entry.period.length === 0) return false
  if (!primitives.instant(String(entry.scheduledAt))) return false
  if (entry.state === 'missing-underlying-price') {
    // 缺价那一档**只许**有这三个键：一个数都不带、也不带腿——
    // 拿一条腿（或这一档合并的数）说成「有数」，正是这条契约要挡的事。
    return primitives.exact(value, ['period', 'scheduledAt', 'state'])
  }
  if (!primitives.exact(value, ['period', 'scheduledAt', 'state'],
    ['notionalUsd', 'callShare', 'putShare', 'btc', 'eth'])) return false
  if (entry.state !== 'available') return false
  if (typeof entry.notionalUsd !== 'number' || !Number.isFinite(entry.notionalUsd)) return false
  // `available` ⇒ 两条腿都在：只验「恰好都在时的和」会放过「只带一条腿、拿它当这一档的数」。
  if (!isOptionsExpiryLeg(entry.btc, primitives) || !isOptionsExpiryLeg(entry.eth, primitives)) return false
  const btc = (entry.btc as MarketCalendarOptionsExpiryLeg).notionalUsd
  const eth = (entry.eth as MarketCalendarOptionsExpiryLeg).notionalUsd
  return Math.abs(entry.notionalUsd - (btc + eth)) <= 1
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
  if (!primitives.exact(value, ['day'], ['closed', 'earlyClose', 'lateOpen', 'holiday', 'exchangeHoliday'])) return false
  if (typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day)) return false
  const present = ['closed', 'earlyClose', 'lateOpen', 'holiday', 'exchangeHoliday'].filter((key) => Object.hasOwn(value, key))
  if (present.length === 0) return false
  // `exchangeHoliday` 只是**注脚**：它说明「这一天为什么关」，自己撑不起一天。放它独立成条，
  // 月格就会把这天折成「联邦假日」（`holidayCellWord` 的兜底），把交易所口径说成联邦口径。
  if (present.every((key) => key === 'exchangeHoliday')) return false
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
    if (!primitives.text(value.holiday.name) || value.holiday.name.trim() === ''
      || !primitives.text(value.holiday.key)) return false
  }
  // 交易所给的假日名：与联邦那个**并列**，各自校验（缺 key、别的交易所、空名字都不合法）。
  if (Object.hasOwn(value, 'exchangeHoliday')) {
    if (!primitives.exact(value.exchangeHoliday, ['exchange', 'name', 'key'])
      || value.exchangeHoliday.exchange !== exchange) return false
    if (!primitives.text(value.exchangeHoliday.name) || value.exchangeHoliday.name.trim() === ''
      || !primitives.text(value.exchangeHoliday.key)) return false
  }
  return true
}

/** 可缺省的小字符串（`dayType` 是源值原样透传）：缺席是 `undefined`，出现就必须是短文本。 */
function optionalText(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length > 0 && value.length <= 40
    && !/[\u0000-\u001f\u007f]/u.test(value))
}

