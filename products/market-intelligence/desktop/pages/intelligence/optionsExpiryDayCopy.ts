import type { MarketCalendarOptionsExpiry } from '../../../contracts/macro/marketCalendarQueryContracts'
import { formatDashboardNotional } from './dashboardOpenInterestModel'

/**
 * 期权到期那一行的**文案与数字**：四态各出各的词，读得到几条腿就出几条。
 *
 * 四条口径写在这里、不许在渲染处重判（定稿表 `pages.intelligence.portal.calendar.optionsExpiry`）：
 * 1. 三个「没有数字」的词**不许互换**：未接入＝源没接；暂时读不到＝接了、这次失败；未提供＝有 OI、没标的价。
 *    四态**照常出这一行**——它不是「没有到期」。
 * 2. `available` 出 BTC / ETH 两腿金额与占比；`{calls}`/`{puts}` 是 0–100 的整数，来自同一份 OI 快照。
 * 3. `totalNotionalUsd` **不画**（那是卡片合计的）。两个非 `available` 状态**逐腿说清**：
 *    有数那条出金额，缺的那条写这一块自己的词（暂时读不到 / 未提供）；一条有数的都没有时只出
 *    行首那个词一次。**不许把一条腿摆到合计位上**，所以这一行没有合计这个词。
 * 4. 来源位「仅 Deribit」归**详情头部**（定稿表那一行），四个状态都出。
 *
 * 金额走全仓统一的 `formatDashboardNotional`，时刻由调用方用壳的格式化器按 UTC 渲染（带时区标识）。
 */
export const optionsExpiryCopyBase = 'pages.intelligence.portal.calendar.optionsExpiry'

/**
 * 标准表里期权主到期那一行的事件码（08:00 那个）。**数值位挂在它上面**，不另起一行——
 * 同一天两个名字、两个日期，读者会以为是两件事。码表那边（`marketCalendarCodeNames`）也有这个键，
 * 用例里交叉断言，改一边另一边会红。
 */
export const optionsExpiryEventKey = 'evt.options-expiry'

const stateWordKey = Object.freeze({
  'not-collected': 'notConnected',
  unreadable: 'temporarilyUnreadable',
  'missing-underlying-price': 'notProvided'
} as const)

export type OptionsExpiryLeg = Readonly<{
  symbol: 'BTC' | 'ETH'
  /** 有数那条的金额；缺标的价那条没有金额，只有 `word`。 */
  amount?: string
  share?: string
  /** 缺数那条为什么没有数：定稿表那句状态词，绝不补 0。 */
  word?: string
}>

export type OptionsExpiryDayCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  /** 规模标签（`sizeLabel`）：数字块与三个词都挂在它后面。 */
  label: string
  /**
   * 详情**第一句**（定稿表 `scopeSentence`）：范围写死，正文档——不是灰注、也不进 ⓘ。
   * PRD §2④ 要求它排在数字之前：读者先知道「只算 Deribit 一家」，再看规模。
   */
  scope: string
  /**
   * 来源位（定稿表 `venueOnly`），行首那一句「仅 Deribit」。
   * 定稿表把它归给**详情头部**（卡片行的覆盖范围由 `sizeLabel` 自己说），四个状态都出——
   * 读不到的时候，读者更需要知道这个规模只算一家。
   */
  venue: string
  /**
   * 各腿的金额与占比，顺序固定 BTC → ETH。
   *
   * `available` 两条都在；`unreadable` / `missing-underlying-price` **有几条出几条**（契约允许
   * 详情里一条有数一条缺，详情就该把有数那条放出来）；`not-collected` 一条都不出——那句是
   * 「还没采」，同一块里再摆数字是自相矛盾。
   */
  legs?: readonly OptionsExpiryLeg[]
  /** 非 `available` 时那三个词之一。 */
  word?: string
  /** ⓘ：未平仓快照时刻 + 单所口径。 */
  helpLines?: readonly string[]
}>

/**
 * 卡片上**合计**那一位：一个数（BTC + ETH）或三个「没有数字」的词之一。
 *
 * - `available` 且契约给了 `totalNotionalUsd` → 金额（`formatDashboardNotional`，不手拼）；
 * - `available` 但合计缺席（只有一条腿有数）→ **未提供**，不用 0、也不拿那条腿顶（0 是一个数，不是「没有」）；
 * - 其余三态各出各自的词。
 *
 * 这一行读作 **「仅 Deribit ｜ $1.20B」**：来源位 + 金额/词 + ⓘ，**不印规模标签**。
 * 标签（`sizeLabel`）自带 Deribit、是给详情写的（PRD §2③），并排就是一行两个 Deribit；
 * 卡片要的覆盖范围由来源位说清（PRD §2②）。
 */
export type OptionsExpiryTotalCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  /**
   * 这一行的名字（定稿表 `title.monthly` / `title.quarterly`）。
   * 不复用 readableNames：那张表没有这个事件码，回落会**把原始码印给读者**。
   */
  title: string
  venue: string
  value: string
  /** ⓘ：单所口径那一句（数字标签旁的说明）。 */
  help?: string
}>

export function optionsExpiryTotalCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string
): OptionsExpiryTotalCopy {
  const venue = resolveKey(`${optionsExpiryCopyBase}.venueOnly`)
  // 季度末那一次（3/6/9/12 月）只多一句，不另提一档：Deribit 没有独立的季度合约。
  const month = Number(entry.day.slice(5, 7))
  const quarterly = month === 3 || month === 6 || month === 9 || month === 12
  const title = resolveKey(`${optionsExpiryCopyBase}.title.${quarterly ? 'quarterly' : 'monthly'}`)
  const value = entry.state !== 'available'
    ? resolveKey(`${optionsExpiryCopyBase}.${stateWordKey[entry.state]}`)
    : entry.totalNotionalUsd === undefined
      ? resolveKey(`${optionsExpiryCopyBase}.notProvided`)
      : formatDashboardNotional(entry.totalNotionalUsd)
  const caveat = resolveKey(`${optionsExpiryCopyBase}.caveat`)
  return caveat === ''
    ? { state: entry.state, title, venue, value }
    : { state: entry.state, title, venue, value, help: caveat }
}

export function optionsExpiryDayCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string,
  formatInstant: (instant: string) => string
): OptionsExpiryDayCopy {
  const label = resolveKey(`${optionsExpiryCopyBase}.sizeLabel`)
  const venue = resolveKey(`${optionsExpiryCopyBase}.venueOnly`)
  /**
   * 逐腿一条规则，四态共用（渲染处不再判）：
   * - `not-collected` 一条都不出——「还没采」旁边摆数字是自相矛盾；
   * - 其余三态**有数的那条出金额**，缺的那条**留在原位写这一块自己的词**（`unreadable` → 暂时读不到、
   *   `missing-underlying-price` → 未提供）。PRD §2②：详情允许一条有数一条缺；整条腿消失，读者会
   *   读成「那个资产那天没有到期」；
   * - 一条有数的都没有时不出腿，由行首那个词说一次——整块没有数，逐腿再各写一遍同一个词是噪音。
   */
  const symbols = [['BTC', entry.btc], ['ETH', entry.eth]] as const
  const stateWord = entry.state === 'available'
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.${stateWordKey[entry.state]}`)
  const withNumber = symbols.filter(([, leg]) => leg !== undefined)
  const legs = entry.state === 'not-collected' || withNumber.length === 0
    ? []
    : symbols.flatMap(([symbol, leg]) => leg === undefined
      ? (stateWord === undefined ? [] : [legWord(symbol, stateWord)])
      : [legCopy(symbol, leg, resolveKey)])
  const scope = resolveKey(`${optionsExpiryCopyBase}.scopeSentence`)
  if (entry.state !== 'available') {
    // 行首那个词只在「这一块没有腿」时出现一次；腿已经各自带着它，再说一遍就是同一行两遍。
    return {
      state: entry.state,
      label,
      scope,
      venue,
      ...(legs.length === 0 && stateWord !== undefined ? { word: stateWord } : {}),
      ...(legs.length === 0 ? {} : { legs })
    }
  }
  const caveat = resolveKey(`${optionsExpiryCopyBase}.caveat`)
  const snapshot = entry.snapshotAt === undefined
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.snapshot`).replace('{time}', formatInstant(entry.snapshotAt))
  return {
    state: entry.state,
    label,
    scope,
    venue,
    legs,
    helpLines: [...(snapshot === undefined ? [] : [snapshot]), caveat].filter((line) => line !== '')
  }
}

/** 缺数那条：占着它自己的位置写这一块的状态词，不消失、不补 0。 */
function legWord(symbol: 'BTC' | 'ETH', word: string): OptionsExpiryLeg {
  return { symbol, word }
}

function legCopy(
  symbol: 'BTC' | 'ETH',
  leg: Readonly<{ notionalUsd: number; callShare?: number; putShare?: number }>,
  resolveKey: (key: string) => string
): OptionsExpiryLeg {
  const amount = formatDashboardNotional(leg.notionalUsd)
  // 占比成对出现（契约保证）；没有 OI 时两者一起缺席，不许写 0。
  const share = leg.callShare === undefined || leg.putShare === undefined
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.callsPuts`)
      .replace('{calls}', String(Math.round(leg.callShare * 100)))
      .replace('{puts}', String(Math.round(leg.putShare * 100)))
  return share === undefined ? { symbol, amount } : { symbol, amount, share }
}

