import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'

/**
 * 方向问的提示词与事件类判据。
 *
 * 从 `newsSentimentFieldScoring.ts` 拆出来的理由不是行数（那个文件贴着 500 行门禁），
 * 是职责：这一份只管「怎么问方向/实体/事件类」。
 */

/**
 * 事件类的判据（2026-12-08 实测校准）：只给 11 个名字，小模型只认得出最典型的词，
 * 宏观类一律落 `other`——国债拍卖那条剥完模板符之后仍然是 `other`。每类补半句「什么时候算它」，
 * 判据仍写在这一个提示词里（不拆问：拆了调用次数与耗时都翻倍）。
 */
export const NEWS_SENTIMENT_EVENT_KIND_CRITERIA: Readonly<Record<NewsSentimentEventKind, string>> = Object.freeze({
  exploit: 'a hack, breach or stolen funds',
  halt: 'trading or withdrawals suspended or resumed',
  listing: 'an exchange adds a coin or pair',
  delisting: 'an exchange removes a coin or pair',
  'etf-approval': 'a fund or ETF approved, rejected or launched',
  enforcement: 'a regulator fines, charges or bans someone',
  'macro-release': 'a central bank, treasury or statistics office RELEASES a number or decision — rate decisions, treasury auctions, CPI, GDP, payrolls; if the item reports such a release, choose this even when policy is also mentioned',
  policy: 'a law, rule or government policy is decided or proposed; never a data release',
  'market-move': 'a price move (up/down/breakout/volatility) is the news itself; flows belong to etf-flow or capital-flow',
  'etf-flow': 'ETF creations/redemptions or net inflows/outflows; not a price move',
  'capital-flow': 'stablecoin issuance/redemption, exchange net flows or liquidations; not a price move',
  corporate: 'a company acts: earnings, funding, layoffs, treasury purchase',
  other: 'nothing above fits'
})

export const DIRECTION_SYSTEM = [
  'You score one crypto-market article. Answer with exactly ONE line:',
  'direction | entities | eventKind',
  'direction is one of: bullish, bearish, neutral, mixed.',
  'entities are 0-3 coin or institution names that appear in the article, comma separated; leave empty when none.',
  'eventKind is ONE of the following; pick the first whose description fits, and use "other" only when none does:',
  ...NEWS_SENTIMENT_EVENT_KINDS.map((kind) => `${kind} = ${NEWS_SENTIMENT_EVENT_KIND_CRITERIA[kind]}`),
  'Example: bearish | BTC,ETF | exploit',
  'No explanation, no markdown.'
].join(' ')
