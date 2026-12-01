/**
 * What a conclusion may and may not say: the length limits, the wording that only makes sense to
 * the machinery that produced the brief, and the forecasts the product forbids.
 *
 * Kept apart from the validation flow so the rules can be read — and argued about — on their own.
 */

/**
 * 六块里的正文**不设字数上限**（用户 2026-11-30：截断比写长更糟）。这里只剩结构上限：
 * 条数、证据条数，以及方向芯片那一句的 48 字（它是 chip，不是正文）。
 */
export const maximumEvidenceRefs = 8

/**
 * 日报正文只读这两条期限（用户 2026-11-30 定，闭集）。
 *
 * 理由：路径换档与 10Y−2Y 价差都要这两条；5Y 夹在中间会让「这次换档是哪一段在动」说不清。
 * 3M、5Y、30Y 出现在正文里就是错——所以这是一个**闭集**，多一条即红（见用例）。
 */
export const briefYieldTerms = Object.freeze(['2Y', '10Y'] as const)
export const maximumConditions = 3
export const maximumCounterEvidence = 3
export const maximumWatchItems = 4
export const maximumListItems = 4
/** A marker, not a paragraph: the reader sees it as a chip beside the direction tag. */
export const maximumRegimeMarkerLength = 48

/**
 * Labels that say nothing until they name the object that moved and the number it moved by. The
 * same sentence must carry a concrete market object or a number, otherwise the label is filler.
 */
export const vagueWordingTerms = [
  '分化', '承压', '风险偏好', '流动性',
  'divergence', 'under pressure', 'risk appetite', 'liquidity'
] as const

export const concreteAnchorPattern = /稳定币|美元|美债|国债|收益率|利率|资金费率|净流入|净流出|现货|期货|期权|比特币|以太坊|美联储|降息|加息|纳斯达克|标普|黄金|原油|美元指数|\b(?:etf|btc|eth|stablecoins?|dollars?|treasur(?:y|ies)|yields?|rates?|funds?|exchanges?|on-chain|open interest|funding|inflows?|outflows?|spot|futures|options|bitcoins?|ether|fed|nasdaq|s&p|gold|oil|dxy)\b/i

export const clockTimePattern = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/
export const marketEventPattern = /CPI|PCE|GDP|PMI|FOMC|非农|议息|美联储|利率决议|公布|发布|数据|财报|开盘|收盘|盘前|盘后|拍卖|结算|交割|减半|升级|硬分叉|release|print|data|report|open|close|auction|settlement|decision|meeting|announcement|payrolls|inflation/i

/**
 * The mechanism chain: what changed → through what channel → BTC/ETH pressure or support. A
 * conclusion that only lists releases and moves has no link between them and is rejected.
 */
export const mechanismPattern = /因为|由于|导致|使得|进而|通过|传导|推动|压制|带动|引发|造成|驱动|\bbecause\b|\bleads?\s+to\b|\bled\s+to\b|\bleading\s+to\b|\bthrough\b|\bdriven\s+by\b|\bdrives?\b|\bpushes?\b|\bweighs?\s+on\b|\btransmits?\b/i

export const outlookStancePattern = /偏多|偏空|震荡|区间|看多|看空|中性|\b(?:bullish|bearish|range|choppy|sideways|neutral)\b/i
/**
 * "BTC against ETH", in the ways a person actually writes it.
 *
 * The first list is the taut form the prompt suggests. Real output says "相对 BTC 更弱" and "比 ETH
 * 更抗跌" — same fact, one word in between — and a pattern that only accepts the taut form rejects
 * the model for not reciting the whitelist word for word. The asset may sit inside the comparison,
 * so it is allowed to.
 */
const comparisonAsset = '(?:BTC|ETH|比特币|以太坊)'
export const relativeStrengthPattern = new RegExp(
  [
    '强于', '弱于', '跑赢', '跑输', '优于', '落后', '相对更强', '相对更弱', '更抗跌', '领涨', '领跌',
    `相对\\s*${comparisonAsset}\\s*[更偏]\\s*[强弱]`,
    `(?:相对于|相较于|比)\\s*${comparisonAsset}[^，。；]{0,12}?[更偏]\\s*[强弱]`,
    `[强弱]\\s*于\\s*${comparisonAsset}`,
    '\\b(?:outperform(?:s|ed|ing)?|underperform(?:s|ed|ing)?|stronger|weaker|relative\\s+strength)\\b',
    '\\b(?:stronger|weaker)\\s+than\\s+(?:BTC|ETH)\\b'
  ].join('|'),
  'i'
)
export const conditionalPattern = /若|如果|一旦|假如|假若|除非|\bif\b|\bwhen\b|\bunless\b/i
