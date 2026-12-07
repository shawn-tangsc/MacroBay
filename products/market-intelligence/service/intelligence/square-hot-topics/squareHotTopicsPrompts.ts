import { newsQualityCriteria } from '../analysis/newsQualityCriteria'
import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import type { SquareHotTopicTopicState } from './squareHotTopicsStore'

/**
 * 热点线的两条提示词（2026-12-07 第二段）。
 *
 * 与新闻线**分开**：新闻线判「一条报道」，热点判「一群人在争什么」；版本各自升、各留痕。
 * 但「合格判据」**复用** `analysis/newsQualityCriteria.ts` 那一份（五问 / 一票否决 / 150–250 字 /
 * 说不出来也要说）——那份措辞刻意不绑「新闻」，就是给这条线用的，不许另写一份。
 *
 * 代码只做结构校验（slug/事件类/重要性/三段形状/身份行由代码前置），**不做句式白名单**。
 */
export const SQUARE_HOT_TOPICS_CLASSIFY_PROMPT_VERSION = 'square-hot-topics-classify-v1'
export const SQUARE_HOT_TOPICS_INTERPRET_PROMPT_VERSION = 'square-hot-topics-interpret-v1'

/** 重要性过这条线才做三段解读（与新闻线阈值一致：≥4）。 */
export const SQUARE_HOT_TOPICS_IMPORTANCE_THRESHOLD = 4

export type SquareHotTopicsClassifyItem = Readonly<{
  slug: string
  coin?: string
  sector?: string
  eventKind: NewsSentimentEventKind
  importance: number
  why?: string
}>

export type SquareHotTopicsClassifyParse = Readonly<{
  state: 'ok'
  items: readonly SquareHotTopicsClassifyItem[]
  rejected: readonly Readonly<{ slug: string; code: string }>[]
}>

const IMPORTANCE_SCALE = [
  '1 = 小众闲聊，跟市场没关系',
  '2 = 单一币种/小圈子的讨论',
  '3 = 一类资产或板块在争',
  '4 = 影响整体风险偏好或 BTC/ETH',
  '5 = 可能改变趋势的争议'
]

export function buildSquareHotTopicsClassifyMessages(topics: readonly SquareHotTopicTopicState[]): Array<{ role: 'system' | 'user'; content: string }> {
  const system = [
    'You classify trending topics from a crypto exchange social-trends board.',
    'Return JSON only: {"items":[{"slug":"...","coin":"BTC","sector":"...","eventKind":"...","importance":1-5,"why":"..."}]}',
    'Use each input slug exactly once; never invent a slug or a topic.',
    'coin and sector are short labels; omit them when the topic does not name one.',
    'eventKind is ONE of: ' + NEWS_SENTIMENT_EVENT_KINDS.join(', ') + '; use "other" when none fits.',
    'importance is how much this topic matters to a crypto trader, using only these five levels: ' + IMPORTANCE_SCALE.join('；') + '。',
    'why is at most 40 characters, one sentence saying what is worth reading here.',
    'Do not write the topic name or its link; the code already has them.'
  ].join(' ')
  const user = JSON.stringify({
    topics: topics.map((topic) => ({
      slug: topic.slug,
      topicTag: topic.topicTag,
      topicUrl: topic.topicUrl,
      rank: topic.rank,
      ...(topic.discussingCount === undefined ? {} : { discussingCount: topic.discussingCount })
    }))
  })
  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ]
}

/** 事件类只认闭集；未知/缺省不给 `other` 蒙混，按「这条坏了」丢。 */
function parseEventKind(value: unknown): NewsSentimentEventKind | undefined {
  return typeof value === 'string' && (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(value)
    ? value as NewsSentimentEventKind
    : undefined
}

function shortText(value: unknown, max: number): string | undefined | false {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  return trimmed.length <= max ? trimmed : false
}

/**
 * 批量分类的**逐条**校验：坏的那一条只记码，绝不拖垮整批。
 * 返回的 `rejected` 由调用方写 `classify-invalid:<原因>` 并让它保持 pending。
 */
export function parseSquareHotTopicsClassifyOutput(raw: unknown, expectedSlugs: readonly string[]): SquareHotTopicsClassifyParse {
  const expected = new Set(expectedSlugs)
  const items: SquareHotTopicsClassifyItem[] = []
  const rejected: Array<{ slug: string; code: string }> = []
  const seen = new Set<string>()
  const reject = (slug: string, code: string): void => { rejected.push({ slug, code: `classify-invalid:${code}` }) }

  const rawItems = raw !== null && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)
    ? (raw as { items: unknown[] }).items
    : []
  for (const entry of rawItems) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const value = entry as Record<string, unknown>
    const slug = typeof value.slug === 'string' ? value.slug.trim() : ''
    if (!slug || !expected.has(slug)) {
      if (slug && !expected.has(slug)) reject(slug, 'unknown-slug')
      continue
    }
    if (seen.has(slug)) { reject(slug, 'duplicate-slug'); continue }
    seen.add(slug)

    const eventKind = parseEventKind(value.eventKind)
    if (eventKind === undefined) { reject(slug, 'event-kind'); continue }
    const importance = value.importance
    if (!Number.isInteger(importance) || (importance as number) < 1 || (importance as number) > 5) { reject(slug, 'importance'); continue }
    const coin = shortText(value.coin, 20)
    if (coin === false) { reject(slug, 'coin'); continue }
    const sector = shortText(value.sector, 40)
    if (sector === false) { reject(slug, 'sector'); continue }
    const why = shortText(value.why, 40)
    if (why === false) { reject(slug, 'why'); continue }

    items.push({
      slug,
      ...(coin === undefined ? {} : { coin }),
      ...(sector === undefined ? {} : { sector }),
      eventKind,
      importance: importance as number,
      ...(why === undefined ? {} : { why })
    })
  }
  for (const slug of expectedSlugs) {
    if (!seen.has(slug) && !rejected.some((entry) => entry.slug === slug)) reject(slug, 'missing-item')
  }
  return { state: 'ok', items, rejected }
}

/** 身份行：`#话题名` + 链接，由代码前置；模型不写、也不改写。 */
export function squareHotTopicsIdentityLine(topic: Pick<SquareHotTopicTopicState, 'topicTag' | 'topicUrl'>): string {
  return `${topic.topicTag} · ${topic.topicUrl}`
}

export function buildSquareHotTopicsInterpretMessages(input: {
  topic: SquareHotTopicTopicState
  classification: SquareHotTopicsClassifyItem
  peers: readonly SquareHotTopicTopicState[]
}): Array<{ role: 'system' | 'user'; content: string }> {
  const system = [
    'You write the interpretation of ONE trending topic, not a news article.',
    'Shape: three paragraphs — 1) what the crowd is actually arguing about; 2) why it is hot, using this topic OWN rank/discussion count and the same-round peers; 3) what would make it go cold, pointing to a specific reading or range.',
    'Use only the readings given below; a number absent from the input must not appear. Numbers carried by the topic text itself must be attributed as "话题称".',
    'Do not write buy/sell advice or target prices.',
    'The first line (the #topic identity and its link) is prepended by code: do not write it and do not rewrite it.',
    ...newsQualityCriteria('zh-CN'),
    'Return JSON only: {"paragraphs":["...","...","..."]} — exactly three non-empty Chinese paragraphs.'
  ].join(' ')
  const user = JSON.stringify({
    topic: {
      tag: input.topic.topicTag,
      url: input.topic.topicUrl,
      rank: input.topic.rank,
      ...(input.topic.discussingCount === undefined ? {} : { discussingCount: input.topic.discussingCount })
    },
    classification: input.classification,
    peers: input.peers.map((peer) => ({
      tag: peer.topicTag,
      rank: peer.rank,
      ...(peer.discussingCount === undefined ? {} : { discussingCount: peer.discussingCount })
    }))
  })
  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ]
}

export type SquareHotTopicsInterpretParse =
  | Readonly<{ state: 'ok'; paragraphs: readonly [string, string, string] }>
  | Readonly<{ state: 'failed'; code: string }>

export function parseSquareHotTopicsInterpretOutput(raw: unknown): SquareHotTopicsInterpretParse {
  const paragraphs = raw !== null && typeof raw === 'object' && Array.isArray((raw as { paragraphs?: unknown }).paragraphs)
    ? (raw as { paragraphs: unknown[] }).paragraphs
    : undefined
  if (paragraphs === undefined || paragraphs.length !== 3) return { state: 'failed', code: 'interpret-invalid:paragraphs' }
  const trimmed = paragraphs.map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
  if (trimmed.some((entry) => entry.length === 0)) return { state: 'failed', code: 'interpret-invalid:empty-paragraph' }
  return { state: 'ok', paragraphs: [trimmed[0]!, trimmed[1]!, trimmed[2]!] }
}
