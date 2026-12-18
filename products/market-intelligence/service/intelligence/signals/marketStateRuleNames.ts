/**
 * 规则 id → 读者名（纯数据，只此一处）。
 *
 * **为什么放在这里而不是 `productText`**：那边是**读者可见的整句文案表**（「市场急动，已开始分析」这种
 * 带语气的状态句，判定行直接上屏）；这里是**id → 名字的映射**，给触发那句人话拼句子用
 * （「BTC 急动 · 15 分钟」）。两张表职责不同，不能合并。
 *
 * 但**族名必须逐字一致**：判定行说「市场急动」、触发段说「BTC 急动」，读者才认得出是同一条规则。
 * 所以每条族的名字本体写在 `marketStateRuleFamilyPhrases`，由 `marketStateRuleNames.test.ts`
 * 逐字比对 `productText` 里那四条 reason 文案——文案改了而这里没改，用例红。
 *
 * **为什么没有相对强弱换人**：按 2026-11-28 拍定的 A 案，它**只标图 + 发通知**，不进分析、不写账本，
 * 因此**没有 ruleId**，也到不了触发段。给它编一个名字就是第二套永远用不上的名字；将来若升 B 案进分析，
 * 随那时补进这张表。
 *
 * 名字里**不带窗口**：窗口由触发段自己写（「15 分钟」「近三日」），名字只回答「哪条规则 + 哪条腿」。
 * 纳指那条腿现在走 QQQ 代理（真实纳指不在套餐里，`cf2474277`），名字里自认这一点。
 */

/** 这四条族名对应的 reason 码，与 derivatives 包内 i18n 的 `triggerStatus.reasons` 同一批键。 */
export type MarketStateRuleReasonCode =
  | 'market-state-sharp-move'
  | 'market-state-range-break'
  | 'market-state-reading-flip'
  | 'market-state-no-match'

/**
 * 每条族的**名字本体**：必须是那条 reason 文案的**逐字片段**，不许同义改写。
 * 判定行与触发段说的必须是同一个词，否则读者会以为是两条规则。
 */
export const marketStateRuleFamilyPhrases: Readonly<
  Record<MarketStateRuleReasonCode, Readonly<{ zh: string; en: string }>>
> = Object.freeze({
  'market-state-sharp-move': { zh: '急动', en: 'sharp market move' },
  'market-state-range-break': { zh: '突破近三日区间', en: 'broke out of its three-day range' },
  'market-state-reading-flip': { zh: '几条线的走势换成了另一种组合', en: 'The lines now add up to a different combination' },
  'market-state-no-match': { zh: '几条线的走势凑不成任何已知组合', en: 'The lines do not add up to any recognized combination' }
})

export type MarketStateRuleName = Readonly<{
  reasonCode: MarketStateRuleReasonCode
  zh: string
  en: string
}>

/**
 * 12 条：五条腿的急动、五条腿的区间突破、判读变化两条。
 *
 * 键是字面量、不从 producer 里 import：这张表是纯数据，不该为了拿常量把整条产出链拉进任何消费者的
 * 依赖图；「不多不少」由用例对着 producer 导出的 id 做集合相等断言（差了、多了都红）。
 */
export const marketStateRuleNames: Readonly<Record<string, MarketStateRuleName>> = Object.freeze({
  'sharp-move-btc': { reasonCode: 'market-state-sharp-move', zh: 'BTC 急动', en: 'BTC sharp market move' },
  'sharp-move-eth': { reasonCode: 'market-state-sharp-move', zh: 'ETH 急动', en: 'ETH sharp market move' },
  'sharp-move-nasdaq': {
    reasonCode: 'market-state-sharp-move',
    zh: '纳指急动（QQQ 代理）',
    en: 'Nasdaq 100 sharp market move (QQQ proxy)'
  },
  'sharp-move-dxy': { reasonCode: 'market-state-sharp-move', zh: '美元急动', en: 'Dollar sharp market move' },
  'sharp-move-gold': { reasonCode: 'market-state-sharp-move', zh: '黄金急动', en: 'Gold sharp market move' },

  'range-break-btc': {
    reasonCode: 'market-state-range-break',
    zh: 'BTC 突破近三日区间',
    en: 'BTC broke out of its three-day range'
  },
  'range-break-eth': {
    reasonCode: 'market-state-range-break',
    zh: 'ETH 突破近三日区间',
    en: 'ETH broke out of its three-day range'
  },
  'range-break-nasdaq': {
    reasonCode: 'market-state-range-break',
    zh: '纳指突破近三日区间（QQQ 代理）',
    en: 'Nasdaq 100 broke out of its three-day range (QQQ proxy)'
  },
  'range-break-dxy': {
    reasonCode: 'market-state-range-break',
    zh: '美元突破近三日区间',
    en: 'Dollar broke out of its three-day range'
  },
  'range-break-gold': {
    reasonCode: 'market-state-range-break',
    zh: '黄金突破近三日区间',
    en: 'Gold broke out of its three-day range'
  },

  /**
   * 判读变化两条**没有腿、也没有数值读数**：名字就是整句，触发段直接用它开头，
   * 不许替它凑一个读数（编数字比不写更坏）。
   */
  'reading-flip': {
    reasonCode: 'market-state-reading-flip',
    zh: '几条线的走势换成了另一种组合',
    en: 'The lines now add up to a different combination'
  },
  'reading-no-match': {
    reasonCode: 'market-state-no-match',
    zh: '几条线的走势凑不成任何已知组合',
    en: 'The lines do not add up to any recognized combination'
  }
})
