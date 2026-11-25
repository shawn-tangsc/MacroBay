import type { MarketCalendarOptionsExpiry } from '../../../contracts/macro/marketCalendarQueryContracts'
import { formatDashboardNotional } from './dashboardOpenInterestModel'

/**
 * 期权到期那一行的**文案与数字**：四态各出各的词，`available` 才出两条腿。
 *
 * 三条口径写在这里、不许在渲染处重判（定稿表 `pages.intelligence.portal.calendar.optionsExpiry`）：
 * 1. 三个「没有数字」的词**不许互换**：未接入＝源没接；暂时读不到＝接了、这次失败；未提供＝有 OI、没标的价。
 *    四态**照常出这一行**——它不是「没有到期」。
 * 2. `available` 才出 BTC / ETH 两腿金额与占比；`{calls}`/`{puts}` 是 0–100 的整数，来自同一份 OI 快照。
 * 3. `totalNotionalUsd` **不画**（那是卡片合计的）；`unreadable` / `missing-underlying-price` 允许带一条已知的腿，
 *    这里也**只出词、不出半条腿**：把一条腿的数摆在合计位上，比空着更坏。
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

export type OptionsExpiryLeg = Readonly<{ symbol: 'BTC' | 'ETH'; amount: string; share?: string }>

export type OptionsExpiryDayCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  /** 规模标签（`sizeLabel`）：数字块与三个词都挂在它后面。 */
  label: string
  /** 只有 `available` 有；顺序固定 BTC → ETH。 */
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
 * 「仅 Deribit」是这一行的来源位，和规模一起由这里给出，渲染处不另判。
 */
export type OptionsExpiryTotalCopy = Readonly<{
  state: MarketCalendarOptionsExpiry['state']
  /**
   * 这一行的名字（定稿表 `title.monthly` / `title.quarterly`）。
   * 不复用 readableNames：那张表没有这个事件码，回落会**把原始码印给读者**。
   */
  title: string
  venue: string
  label: string
  value: string
  /** ⓘ：单所口径那一句（数字标签旁的说明）。 */
  help?: string
}>

export function optionsExpiryTotalCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string
): OptionsExpiryTotalCopy {
  const venue = resolveKey(`${optionsExpiryCopyBase}.venueOnly`)
  const label = resolveKey(`${optionsExpiryCopyBase}.sizeLabel`)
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
    ? { state: entry.state, title, venue, label, value }
    : { state: entry.state, title, venue, label, value, help: caveat }
}

export function optionsExpiryDayCopy(
  entry: MarketCalendarOptionsExpiry,
  resolveKey: (key: string) => string,
  formatInstant: (instant: string) => string
): OptionsExpiryDayCopy {
  const label = resolveKey(`${optionsExpiryCopyBase}.sizeLabel`)
  if (entry.state !== 'available') {
    return { state: entry.state, label, word: resolveKey(`${optionsExpiryCopyBase}.${stateWordKey[entry.state]}`) }
  }
  const legs = ([['BTC', entry.btc], ['ETH', entry.eth]] as const).flatMap(([symbol, leg]) =>
    leg === undefined ? [] : [legCopy(symbol, leg, resolveKey)])
  const caveat = resolveKey(`${optionsExpiryCopyBase}.caveat`)
  const snapshot = entry.snapshotAt === undefined
    ? undefined
    : resolveKey(`${optionsExpiryCopyBase}.snapshot`).replace('{time}', formatInstant(entry.snapshotAt))
  return {
    state: entry.state,
    label,
    legs,
    helpLines: [...(snapshot === undefined ? [] : [snapshot]), caveat].filter((line) => line !== '')
  }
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