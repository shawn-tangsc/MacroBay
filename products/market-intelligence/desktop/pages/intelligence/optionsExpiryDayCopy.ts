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