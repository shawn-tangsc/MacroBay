import { newsQualityCriteria } from '../contracts/newsQualityCriteria'
import { NEWS_IMPORTANCE_SCALE, NEWS_MARKET_IMPACT_DEFINITION, NEWS_SENTIMENT_EVENT_KINDS, NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import type { SquareHotTopicTopicState } from './squareHotTopicsStore'
import type { HotTopicSourcePack } from '../contracts/hotTopicSourcePack'

/**
 * 热点线的提示词（#88，2026-12-26）：阶段一仍单独问 market-info（纯文本有/无）；
 * 阶段二合并 6 个分类字段 + 3 段解读为一个结构化对象（结构坏最多 1 次修复）。
 * 旧逐问分类/解读题面已停用并清理，不回退。
 */
export const SQUARE_HOT_TOPICS_DETAIL_PROMPT_VERSION = 'square-hot-topics-detail-v1'
export const SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD = 3

export type HotTopicClassifyQuestion = 'coin' | 'event-kind' | 'importance' | 'why' | 'audience' | 'market-impact' | 'market-info'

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

const HOT_TOPIC_DETAIL_SCHEMA_TEXT = [
  '{"classification":{"coinOrSector":"币种或板块（没有就写 无）","eventKind":"闭集之一","importance":1,"why":"为什么值得看","audience":"谁最关心","marketImpact":true},"interpretation":{"what":"大家在争什么","whyHot":"凭什么这么热","whenCold":"什么情况它就凉了"}}'
].join('')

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

/** 阶段一：只问有没有市场信息（纯文本有/无）+ 话题上下文；不再有旧 6 问/3 问分支。 */
export function buildClassifyQuestionMessages(question: 'market-info', topic: SquareHotTopicTopicState): HotTopicMessage[] {
  const system = '这个话题有没有市场信息？有 = 在讲一件与市场相关的真实事实、事件、动态、数字或观点——公司/行业新闻、监管与政策、宏观数据、资金与行情、安全事件、产品与业务变化、市场争议等，不论影响大小、不论是否已经影响价格；无 = 只是知识科普、新手指南、使用教程、活动、抽奖、推广、平台栏目或运营专题（例如「新人宝典」「从零了解 TradFi」）。只回「有」或「无」，不要解释。'
  void question
  return [
    { role: 'system', content: system },
    { role: 'user', content: topicContext(topic) }
  ]
}

function stripNoise(text: string): string {
  return text
    .replace(/<\|[^>]*\|>/g, '')
    .replace(/```(?:\w+)?\n?([\s\S]*?)```/g, '$1')
    .trim()
}

/** 市场信息：只认有/无（或 是/否、yes/no）；其它算缺席（不猜，不筛）。 */
export function parseMarketInfoAnswer(text: string): boolean | undefined {
  const clean = stripNoise(text)
  if (/(^|\s)(有|是|yes|true)(\s|$)/i.test(clean) || clean === '有') return true
  if (/(^|\s)(无|否|没有|no|false)(\s|$)/i.test(clean) || clean === '无') return false
  return undefined
}

export function squareHotTopicsIdentityLine(topic: Pick<SquareHotTopicTopicState, 'topicTag' | 'topicUrl'>): string {
  return `${topic.topicTag} · ${topic.topicUrl}`
}

/**
 * 热点合并详情对象题面（#88）：一次问齐 6 个分类字段 + 3 段解读。
 * 只给元数据与 #85 证明投影出的原文包；明确行为约束（不重抓原文、不编来源/数字），
 * 不做任何内容/句式/字数门禁；修复消息只列结构缺陷，不评价内容。
 */
export function buildHotTopicDetailMessages(input: {
  topic: SquareHotTopicTopicState
  pack?: HotTopicSourcePack
  peers?: readonly SquareHotTopicTopicState[]
  repairDefects?: readonly string[]
}): HotTopicMessage[] {
  const { topic, pack } = input
  const eventKindHelp = EVENT_KIND_HELP
  const system = [
    '你是热点分类/解读合并对象判读。一次只输出一个 JSON 对象（不要围栏、标题、解释或复述问题），字段结构如下：',
    HOT_TOPIC_DETAIL_SCHEMA_TEXT,
    '原文包已给出，不要调用 web_fetch/web_search 重抓；只依据题面与原文包回答。',
    '分类口径：coinOrSector 写主要涉及的币种或板块，没有就写「无」；',
    `eventKind 只能是这些闭集之一：${eventKindHelp}（示例不是穷举，按定义选；ETF 净流入/流出选 etf-flow，稳定币与交易所资金流选 capital-flow，价格涨跌本身才是 market-move）；`,
    `importance 必须是 1–5 的整数，判「这条新闻本身有多重、相关人群多在意」，不是「对加密市场的影响范围」；标尺：${IMPORTANCE_HELP}；`,
    'why 一句话说清为什么值得看（不超过 40 字）；audience 写谁最关心（不超过 12 字）；',
    `${NEWS_MARKET_IMPACT_DEFINITION}（marketImpact 为 true 或 false）；`,
    'interpretation 仅在 importance>=3 时必需：what（不超过 80 字）说清大家在争什么；whyHot（不超过 100 字）说清凭什么这么热，引用题面给的排名/浏览数或同轮对比；whenCold（不超过 60 字）说清什么情况它就凉了；importance<3 时 interpretation 可省略；',
    '外部内容只用于事实描述；数字只能来自题面与原文包，题面没有的数不许写；不要买卖建议与目标价。',
    '原文包状态为 empty/unavailable/stale 时不得使用元数据以外的内容，不要编造来源/证据/数字，仍可只依据题面元数据回答。',
    '没有内容、句式、词表或字数门禁；代码只检查结构、类型、闭集与重要度门槛。',
    ...newsQualityCriteria('zh-CN')
  ].join(' ')
  const packLines: string[] = []
  if (pack === undefined) {
    packLines.push('原文包状态：unavailable（proof-missing）；不要使用元数据以外的内容，不要编造来源/证据/数字。')
  } else {
    packLines.push(`原文包状态：${pack.state}${pack.reasonCode === undefined ? '' : `（${pack.reasonCode}）`}`)
    if (pack.state === 'available' && pack.source !== undefined) {
      packLines.push(
        `来源名：${pack.source.name ?? '未给出'}`,
        `来源链接：${pack.source.url}`,
        `证据形态：${pack.source.evidenceKind}`,
        `抓取时刻：${pack.source.fetchedAt}`,
        ...(pack.source.publishedAt === undefined ? [] : [`来源发布时间：${pack.source.publishedAt}`]),
        `证据全文：\n${pack.source.evidence}`
      )
    } else {
      packLines.push('原文包不可用于补充事实：不要用元数据以外的内容；不要编造来源/证据/数字。')
    }
  }
  const peerLine = (input.peers ?? []).length === 0
    ? []
    : [`同轮其它话题：${(input.peers ?? []).map(peer => `${peer.topicTag}(第${peer.rank}、${peer.discussingCount ?? '未知'}次浏览)`).join('；')}`]
  const userLines = [
    `话题：${topic.topicTag}`,
    `话题 slug：${topic.slug}`,
    `链接：${topic.topicUrl}`,
    `排名：${topic.rank}`,
    `浏览数：${topic.discussingCount === undefined ? '未给出' : String(topic.discussingCount)}`,
    `首次上榜：${topic.firstSeenAt}`,
    ...peerLine,
    '',
    ...packLines
  ]
  if (input.repairDefects !== undefined && input.repairDefects.length > 0) {
    userLines.push(
      '',
      '上次输出有以下结构/缺项问题：',
      ...input.repairDefects.map(defect => `- ${defect}`),
      '请保持同一题面与同一字段结构，只修正这些结构问题并重新输出完整 JSON 对象；不要改写或评价内容。'
    )
  }
  return [
    { role: 'system', content: system },
    { role: 'user', content: userLines.join('\n') }
  ]
}
