import type { BriefingMarketRow, BriefingPulseRow, DailyBriefingDocument } from './dailyBriefing'

/**
 * The data region's blocks, decided once for both exports.
 *
 * The card and the copied markdown are two renderers of one edition. When each decided for itself
 * which row belongs where, the same funding rate printed twice (funds group and leverage block) and
 * the leverage and rate-path blocks were missing from the text entirely. So the partition lives
 * here: one function, two consumers, no second opinion about placement.
 *
 * `funding-btc` / `funding-eth` belong to the leverage block, which explains them (direction, open
 * interest, 1h/24h); the funds block keeps stablecoin and the two ETF rows. This cannot be expressed
 * with `visibility` — every row with data is shown — so the split is structural.
 */
export type BriefingDataBlock =
  | Readonly<{ kind: 'price'; row: BriefingMarketRow }>
  | Readonly<{ kind: 'readings'; row: BriefingMarketRow | BriefingPulseRow }>
  | Readonly<{ kind: 'funds'; row: BriefingMarketRow | BriefingPulseRow }>

export type BriefingDataGroups = Readonly<{
  /** BTC and ETH: the two rows that carry a price area and an amplitude. */
  price: readonly BriefingMarketRow[]
  /**
   * The market and sentiment line: the index, the dollar, gold, the nominal yield and fear-and-greed.
   * Five cells in three fixed columns, so the second line keeps an empty cell rather than stretching.
   */
  readings: readonly (BriefingMarketRow | BriefingPulseRow)[]
  /**
   * The money line: the two spot funds and the stablecoin supply — flows and a stock, which is why the
   * heading is "funds" and not "flows". Three fixed columns, one cell each.
   */
  funds: readonly (BriefingMarketRow | BriefingPulseRow)[]
  /** The policy card, when the edition carries one. */
  policyPath: DailyBriefingDocument['data']['policyPath']
  /** The edition's cutoff: a block stamps it once, and a row prints its own time only when it differs. */
  windowEnd: string
  /** The issue day, which the rate card's countdown counts from. */
  editionDate: string
  /** Open interest and funding: shown in the leverage block, never in the readings line. */
  leverage: DailyBriefingDocument['data']['leverage']
  /** The funding rows themselves: the leverage block prints the rate from here, nobody re-reads `funds`. */
  funding: readonly BriefingPulseRow[]
}>

const PRICE_IDS: ReadonlySet<string> = new Set(['btc', 'eth'])
/** Funding lives in the leverage block; printing it here too is the duplicate that started this. */
const LEVERAGE_ONLY_FUND_IDS: ReadonlySet<string> = new Set(['funding-btc', 'funding-eth'])
/**
 * 利率那三格（用户 2026-11-28 定）：10Y、实际 10Y、通胀补偿同一行，形态与「纳指·美元·黄金」
 * 完全一致。实际 10Y 以前被整行排除、只作观察句；现在它与通胀补偿成对出现（缺一个两个都不出，
 * 由构建器保证），所以这里不再排除任何 id——排除表本身删掉，免得下一个人以为「这里还有一个
 * 该被藏起来的读数」。
 */

export function briefingDataGroups(document: DailyBriefingDocument): BriefingDataGroups {
  const market = document.data.market.filter((row) => row.visibility !== 'hidden')
  const funds = document.data.funds.filter((row) => row.visibility !== 'hidden' && !LEVERAGE_ONLY_FUND_IDS.has(row.id))
  const sentiment = document.data.sentiment.fearGreed ? [document.data.sentiment.fearGreed] : []
  return Object.freeze({
    price: Object.freeze(market.filter((row) => PRICE_IDS.has(row.id))),
    // Order is fixed, never by whether a row moved today: a reader who has seen it once should not
    // have to search for the same cell the next morning.
    readings: Object.freeze([
      ...market.filter((row) => !PRICE_IDS.has(row.id)),
      ...sentiment
    ]),
    funds: Object.freeze([
      ...funds.filter((row) => row.id === 'etf-btc'),
      ...funds.filter((row) => row.id === 'etf-eth'),
      ...funds.filter((row) => row.id === 'stablecoin')
    ]),
    policyPath: document.data.policyPath,
    windowEnd: document.edition.windowEnd,
    editionDate: document.edition.date,
    leverage: document.data.leverage,
    funding: Object.freeze(document.data.funds.filter((row) => row.visibility !== 'hidden' && LEVERAGE_ONLY_FUND_IDS.has(row.id)))
  })
}

/**
 * The whole data region as one ordered list, derived from the groups.
 *
 * Derived, not re-walked: a second traversal of `document.data.*` is how the funding rate came to be
 * printed twice (once in the funds block, once in the leverage card) and how a partition function
 * could sit unused while both renderers kept their own loops.
 */
export function briefingDataRowsFromGroups(groups: BriefingDataGroups): readonly (BriefingMarketRow | BriefingPulseRow)[] {
  return Object.freeze([...groups.price, ...groups.readings, ...groups.funds])
}

/** The same list for a caller that holds the document; both read the one partition. */
export function briefingDataRows(document: DailyBriefingDocument): readonly (BriefingMarketRow | BriefingPulseRow)[] {
  return briefingDataRowsFromGroups(briefingDataGroups(document))
}
