import { NEWS_SENTIMENT_STRENGTH_SCALE } from './newsSentimentModel'

/**
 * 强度问的提示词与判档规则。
 *
 * 从 `newsSentimentFieldScoring.ts` 拆出来的理由不是行数（那个文件贴着 500 行门禁），
 * 是职责：这一份只管「怎么问强度」，问法之外的事不在这里。
 */

/**
 * 强度标尺的判档规则（与旧链同一套说法，写一次、两处引用）。
 *
 * 2026-12-09 事故：`31f52a881` 的提交说明写「field 的 STRENGTH_SYSTEM 与旧链标尺同步」，
 * 实际只改了 `parseStrengthAnswer`，提示词仍是旧的按范围写的版本（`4 = BTC/ETH flows or a major venue risk`）。
 * 币圈新闻条条沾 BTC/ETH → 全落 4，高强度占比从 8%／14% 跳到 28%（1806 条里 507 条）。
 */
export const NEWS_SENTIMENT_STRENGTH_RULES = Object.freeze({
  between: 'When a case sits between two levels, take the LOWER one.',
  highNeedsAsset: 'Writing 4 or 5 requires naming the affected mainstream asset (BTC/ETH or a major exchange); if you cannot name one, drop to 3.',
  examples: 'Real examples from our feed (anchors only): 1 = "OKX to Perform Scheduled Maintenance on the RFQ System"; 2 = "A small DeFi token announces a rebrand"; 3 = "A bank completes a tokenised deposit pilot"; 4 = "A spot ETH ETF sees record outflows"; 5 = "A major jurisdiction bans crypto trading".',
  /**
   * 反例（Chief 2026-12-09 实测：4 档占 22%，下面四条都被判成 4）。
   *
   * 只写进题面，不做任何代码降档——档位仍由模型定。
   */
  antiExamples: 'These four recent items were scored 4 and should not have been; each belongs at 3 or lower: "a single 50 BTC transfer sparked a betting dispute" (one transfer), "an analyst said investors should stop trying to predict the bottom" (an opinion), "an entity linked to a project allegedly sold about 1.5 million dollars of its token" (small size), "five servers at a smaller hosting provider were compromised in a theft report" (not a mainstream venue).',
  /** 主流资产那一问的答案随题面下来：它只影响模型自己的判断，不替它算。 */
  mainstreamAnswer: 'The previous answer says whether this directly affects a mainstream asset. When it says 否, levels 4 and 5 are almost never right: an opinion, a prediction, a single transfer, a small project or a non-mainstream venue is 3 or lower, no matter how alarming the wording is.'
})

/**
 * 强度问的提示词：标尺**逐条抄 `NEWS_SENTIMENT_STRENGTH_SCALE`**（旧链同一份数组），
 * 三条判档规则也来自上面那个常量。这里不许再写第二份标尺文本——上一笔就是写了两份、只改一份。
 */
export const STRENGTH_SYSTEM = [
  'You score one crypto-market article. Answer with ONLY one integer from 1 to 5.',
  'The scale is anchored on what the reader would have to do; copy these definitions verbatim:',
  ...NEWS_SENTIMENT_STRENGTH_SCALE.map((entry) => `${entry.level} = ${entry.definition}`),
  NEWS_SENTIMENT_STRENGTH_RULES.between,
  NEWS_SENTIMENT_STRENGTH_RULES.highNeedsAsset,
  NEWS_SENTIMENT_STRENGTH_RULES.examples,
  NEWS_SENTIMENT_STRENGTH_RULES.antiExamples,
  NEWS_SENTIMENT_STRENGTH_RULES.mainstreamAnswer,
  'No words, no explanation.'
].join(' ')
