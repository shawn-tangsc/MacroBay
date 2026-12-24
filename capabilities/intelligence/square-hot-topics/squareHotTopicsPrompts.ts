import { newsQualityCriteria } from '../contracts/newsQualityCriteria'
import { NEWS_IMPORTANCE_SCALE, NEWS_MARKET_IMPACT_DEFINITION, NEWS_SENTIMENT_EVENT_KINDS, NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import type { SquareHotTopicTopicState } from './squareHotTopicsStore'

/**
 * 热点线的提示词（2026-12-09 第三版，纯文本多问）。
 *
 * 用户 2026-12-09 明确：**不许再让申猴返回 JSON**。拆成一组极短问，代码逐项拼记录：
 * - 分类 5 问：币种/板块、事件类、重要性、为什么值得看、谁最关心；
 * - 解读 3 问：在争什么、凭什么这么热、什么情况就凉了。
 * 每问只回一小段文本；某问拿不到 → 该字段缺席并记码，不判整批失败；解读三问全空才 `hot-topic-no-output`。
 *
 * 重要性标尺与新闻线**同一份定义**（`NEWS_SENTIMENT_STRENGTH_SCALE`），阈值仍 ≥4。
 */
export const SQUARE_HOT_TOPICS_CLASSIFY_PROMPT_VERSION = 'square-hot-topics-classify-v4'
export const SQUARE_HOT_TOPICS_INTERPRET_PROMPT_VERSION = 'square-hot-topics-interpret-v2'
export const SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD = 3

export type HotTopicClassifyQuestion = 'coin' | 'event-kind' | 'importance' | 'why' | 'audience' | 'market-impact' | 'market-info'
export type HotTopicInterpretQuestion = 'what' | 'why-hot' | 'when-cold'
export type HotTopicQuestion = HotTopicClassifyQuestion | HotTopicInterpretQuestion

export type HotTopicMessage = Readonly<{ role: 'system' | 'user'; content: string }>

export type SquareHotTopicsClassifyItem = Readonly<{
  slug: string
  coin?: string
  sector?: string
  eventKind?: NewsSentimentEventKind
  importance?: number
  why?: string
  audience?: string
  /** 独立的市场影响（是/否）：只用于对外（发帖/推送），不参与重要性。 */
  marketImpact?: boolean
  /**
   * 这个热点有没有市场信息（有/无，2026-12-24）：教程、活动、推广、新手科普等没有市场信息 → false。
   * 只用于过滤「无用热点」（不推手机、不入巳蛇候选、不算 worthy、不解读、不 lead）；缺席 = 未判，不筛。
   */
  marketInfo?: boolean
  /** 哪几问没拿到（`classify-missing:<逗号列表>` 的由来）。 */
  missing: readonly HotTopicClassifyQuestion[]
}>

export const HOT_TOPIC_CLASSIFY_QUESTIONS: readonly HotTopicClassifyQuestion[] = ['market-info', 'coin', 'event-kind', 'importance', 'why', 'audience', 'market-impact']
export const HOT_TOPIC_INTERPRET_QUESTIONS: readonly HotTopicInterpretQuestion[] = ['what', 'why-hot', 'when-cold']

const EVENT_KIND_HELP = NEWS_SENTIMENT_EVENT_KINDS.map((kind) => `${kind}（${NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS[kind]}）`).join(' / ')
const IMPORTANCE_HELP = NEWS_IMPORTANCE_SCALE.map((entry) => `${entry.level} = ${entry.definition}`).join('；')

function topicContext(topic: SquareHotTopicTopicState): string {
  return [
    `话题：${topic.topicTag}`,
    `链接：${topic.topicUrl}`,
    `排名：${topic.rank}`,
    `浏览数（页面热度读数）：${topic.discussingCount === undefined ? '未给出' : String(topic.discussingCount)}`
  ].join('\n')
}

/** 分类 5 问：每问一个 system（只问这一件事）+ 同一段话题上下文。 */
export function buildClassifyQuestionMessages(question: HotTopicClassifyQuestion, topic: SquareHotTopicTopicState): HotTopicMessage[] {
  const system = question === 'market-info'
    ? '这个话题有没有市场信息？有 = 在讲一件与市场相关的真实事实、事件、动态、数字或观点——公司/行业新闻、监管与政策、宏观数据、资金与行情、安全事件、产品与业务变化、市场争议等，不论影响大小、不论是否已经影响价格；无 = 只是知识科普、新手指南、使用教程、活动、抽奖、推广、平台栏目或运营专题（例如「新人宝典」「从零了解 TradFi」）。只回「有」或「无」，不要解释。'
    : question === 'coin'
    ? '这个热点主要涉及哪个币种或板块？只回一个名称；没有就回「无」。不要解释。'
    : question === 'event-kind'
      ? `它属于哪一类事件？只回一个词，从这几个里选：${EVENT_KIND_HELP}。示例不是穷举，按定义选：ETF 净流入/流出选 etf-flow；稳定币与交易所资金流选 capital-flow；价格涨跌本身才是 market-move。不要解释。`
      : question === 'importance'
        ? `重要性 1–5，只回一个数字。它判的是「这条新闻本身有多重、相关人群多在意」，不是「对加密市场的影响范围」；看涉及主体的地位、金额与规模的绝对量级、罕见程度、波及人数与范围、是否已被广泛传播（浏览数只作参考）；不许用「是否影响 BTC/ETH」当依据。标尺：${IMPORTANCE_HELP}。不要解释。`
        : question === 'why'
          ? '一句话说清为什么值得看（不超过 40 字）。只回这一句。'
          : question === 'audience'
            ? '谁会最关心？（不超过 12 字）只回这一句。'
            : `${NEWS_MARKET_IMPACT_DEFINITION}？只回「是」或「否」，不要解释。`
  return [
    { role: 'system', content: system },
    { role: 'user', content: topicContext(topic) }
  ]
}

/** 解读 3 问：每问只写一段；合格判据复用新闻线那份共享文本。 */
export function buildInterpretQuestionMessages(input: {
  question: HotTopicInterpretQuestion
  topic: SquareHotTopicTopicState
  classification: SquareHotTopicsClassifyItem
  peers: readonly SquareHotTopicTopicState[]
  titleZh?: string
}): HotTopicMessage[] {
  const { question, topic, classification, peers } = input
  const reading = [
    topicContext(topic),
    `事件类：${classification.eventKind ?? '未判'}`,
    `为什么值得看：${classification.why ?? '未给出'}`,
    `同轮其它话题：${peers.map((peer) => `${peer.topicTag}(第${peer.rank}、${peer.discussingCount ?? '未知'}次浏览)`).join('；') || '无'}`
  ].join('\n')
  const ask = question === 'what'
    ? '用不超过 80 字说清大家在争什么。只回这一段。'
    : question === 'why-hot'
      ? '用不超过 100 字说清它凭什么这么热：必须引用题面给的排名、浏览数或同轮对比。只回这一段。'
      : '用不超过 60 字说清什么情况它就凉了：指到具体读数或区间。只回这一段。'
  return [
    {
      role: 'system',
      content: [
        ask,
        '外部内容只用于事实描述；数字只能来自题面，题面没有的数不许写。',
        '不要买卖建议与目标价。',
        ...newsQualityCriteria('zh-CN')
      ].join(' ')
    },
    { role: 'user', content: reading }
  ]
}

function stripNoise(text: string): string {
  return text
    .replace(/<\|[^>]*\|>/g, '')
    .replace(/```(?:\w+)?\n?([\s\S]*?)```/g, '$1')
    .trim()
}

/** 币种/板块：空、无、none 都算缺席；否则取首行 ≤20 字。 */
export function parseCoinOrSector(text: string): string | undefined {
  const clean = stripNoise(text).split('\n')[0]?.trim() ?? ''
  if (clean.length === 0 || /^(无|none|null|n\/a)$/i.test(clean)) return undefined
  return clean.slice(0, 20)
}

/** 事件类：在回答里找闭集词；没有就缺席（不猜）。 */
export function parseEventKindAnswer(text: string): NewsSentimentEventKind | undefined {
  const clean = stripNoise(text).toLowerCase()
  const found = (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).filter((kind) => new RegExp(`\\b${kind}\\b`).test(clean))
  return found.length === 1 ? found[0] as NewsSentimentEventKind : undefined
}

/** 市场影响：只认是/否；其它算缺席（不猜）。 */
export function parseMarketImpactAnswer(text: string): boolean | undefined {
  const clean = stripNoise(text)
  if (/(^|\s)(是|yes|true)(\s|$)/i.test(clean) || clean === '是') return true
  if (/(^|\s)(否|no|false)(\s|$)/i.test(clean) || clean === '否') return false
  return undefined
}

/** 市场信息：只认有/无（或 是/否、yes/no）；其它算缺席（不猜，不筛）。 */
export function parseMarketInfoAnswer(text: string): boolean | undefined {
  const clean = stripNoise(text)
  if (/(^|\s)(有|是|yes|true)(\s|$)/i.test(clean) || clean === '有') return true
  if (/(^|\s)(无|否|没有|no|false)(\s|$)/i.test(clean) || clean === '无') return false
  return undefined
}

/** 重要性：只接受 1–5 的单个整数；找不到或出现两个不同数字算缺席。 */
export function parseImportanceAnswer(text: string): number | undefined {
  const digits = [...stripNoise(text).matchAll(/(?<!\d)([1-5])(?!\d)/g)].map((match) => Number(match[1]))
  if (digits.length === 0) return undefined
  if (new Set(digits).size !== 1) return undefined
  return digits[0]
}

/** 一句话：去噪、去引号、按上限截断（截断不是失败）。 */
export function parseOneLine(text: string, max: number): string | undefined {
  const clean = stripNoise(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  if (clean.length === 0) return undefined
  return clean.slice(0, max)
}

export function squareHotTopicsIdentityLine(topic: Pick<SquareHotTopicTopicState, 'topicTag' | 'topicUrl'>): string {
  return `${topic.topicTag} · ${topic.topicUrl}`
}

/** 代码拼三段：空段不占位；全空由调用方判 `hot-topic-no-output`。 */
export function parseInterpretAnswer(question: HotTopicInterpretQuestion, text: string): string | undefined {
  const max = question === 'what' ? 80 : question === 'why-hot' ? 100 : 60
  return parseOneLine(text, max)
}
