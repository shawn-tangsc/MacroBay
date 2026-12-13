import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'

/**
 * 量级题面的「按类锚点 + 真实例子」表（用户 2026-12-13：按行业标准分类评分）。
 *
 * 为什么需要它：同一件事在监管类和漏洞类里，7 分与 9 分不是一个意思。统一尺子只能兜底，
 * 分类锚点才是判据；每类再给两个**真实**例子，模型才分得开（few-shot 优于 zero-shot）。
 *
 * 三条约束：
 * 1. **只进题面**：表里任何内容都不许变成代码里的 if 分支去改分数；
 * 2. **可整体替换**：内容由产品经理那份《分类评分表》提供，这里只留结构，空着就只用通用锚点；
 * 3. **类缺席时不报错**：没有该类的锚点就不拼这三句，题面退化成通用版。
 */
export type NewsMagnitudeClassAnchor = Readonly<{
  /** 该类「一般」（4–6）长什么样：一句可核的锚点。 */
  mid?: string
  /** 该类「重大」（7–8）。 */
  major?: string
  /** 该类「系统性」（9–10）。 */
  systemic?: string
  /** 该类最容易误判的点，一句话。 */
  pitfall?: string
  /** 两个真实例子：「一句话事件 → 该给几分，为什么」。 */
  examples?: readonly string[]
}>

/** 空表：内容待产品经理的《分类评分表》填入；结构先通，空着不影响任何行为。 */
export const NEWS_MAGNITUDE_CLASS_ANCHORS: Readonly<Partial<Record<NewsSentimentEventKind, NewsMagnitudeClassAnchor>>> =
  Object.freeze({})

/** 通用兜底（不按类）：类没有锚点或事件类缺席时用这一份。 */
export const NEWS_MAGNITUDE_GENERAL_ANCHORS: readonly string[] = [
  '1–3 例行（公告、日常波动）；4–6 一般（一个板块会留意）；7–8 重大（影响主流资产或主流机构）；9–10 系统性（可能改变规则或价格结构）。'
]

/**
 * 拼量级那一问的 system 消息。
 *
 * 顺序：通用兜底 → 该类三档锚点（有才拼）→ 该类真实例子（有才拼）→ 误判点（有才拼）。
 * `eventKind` 缺席或该类空着时，只给通用兜底——**不报错、不猜类**。
 */
export function magnitudeSystemFor(eventKind: NewsSentimentEventKind | undefined): string {
  const lines: string[] = [
    '你只判断三件事，严格按格式回一行：magnitude=1-10 | systemic=是/否 | sensitivity=高/中/低。',
    'magnitude 的分档（通用）：',
    ...NEWS_MAGNITUDE_GENERAL_ANCHORS,
    'systemic：主体是不是系统节点——央行/主权机构、头部交易所、主流稳定币发行方、BTC/ETH 本身、大型上市公司。只判主体，不判影响。',
    'sensitivity：市场会不会因此重新估值。高＝会改仓位或定价；中＝会讨论但不改仓；低＝与市场基本无关。'
  ]
  const anchor = eventKind === undefined ? undefined : NEWS_MAGNITUDE_CLASS_ANCHORS[eventKind]
  if (anchor !== undefined) {
    if (anchor.mid !== undefined || anchor.major !== undefined || anchor.systemic !== undefined) {
      lines.push('magnitude 的分档（按这一类，优先于上面的通用分档）：')
      if (anchor.mid !== undefined) lines.push(`4–6：${anchor.mid}`)
      if (anchor.major !== undefined) lines.push(`7–8：${anchor.major}`)
      if (anchor.systemic !== undefined) lines.push(`9–10：${anchor.systemic}`)
    }
    if (anchor.examples !== undefined && anchor.examples.length > 0) {
      lines.push('这一类的真实例子（照着它们的量级感判）：')
      for (const example of anchor.examples) lines.push(`- ${example}`)
    }
    if (anchor.pitfall !== undefined) lines.push(`最容易误判：${anchor.pitfall}`)
  }
  lines.push('三条各判各的，互不推导；判不出哪一项就把那一项照原样留空（例如 systemic= ），不要编一个值。')
  return lines.join('\n')
}

/** 事件类闭集（供题面自检与用例断言「15 类都能取到结构」）。 */
export const NEWS_MAGNITUDE_CLASS_KINDS = NEWS_SENTIMENT_EVENT_KINDS
