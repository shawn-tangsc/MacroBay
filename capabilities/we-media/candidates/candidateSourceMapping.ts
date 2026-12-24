import type {
  PostCandidateSourceBloggerPost,
  PostCandidateSourceNewHotTopicItem,
  PostCandidateSourceNewsMaterial,
  PostCandidateSourceWorthyItem
} from '../contracts/candidateSourcePort'

/** 事实行（产品定稿 §18.2）：话题名 + 真实排名/浏览数；缺浏览数整段省略，不写解读/进度。 */
export function hotTopicFactLineOf(topicTag: string, rank: number, discussingCount?: number): string {
  const tag = topicTag.trim()
  const rankText = String(Math.trunc(rank))
  if (typeof discussingCount !== 'number' || !Number.isFinite(discussingCount)) {
    return `${tag}（币安广场热榜第 ${rankText} 名）`
  }
  const views = String(Math.trunc(discussingCount)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${tag}（币安广场热榜第 ${rankText} 名 · 浏览 ${views}）`
}

/** 新上榜热点单条映射（§13）：不等 worthy/解读，抓取即入池；text 只放事实行。 */
export function newHotTopicCandidateOf(item: PostCandidateSourceNewHotTopicItem): Record<string, unknown> | undefined {
  const slug = item.slug.trim()
  const tag = item.topicTag.trim()
  const url = item.topicUrl.trim()
  if (slug === '' || tag === '' || url === '' || !Number.isFinite(item.rank)) return undefined
  const eventAt = Date.parse(item.firstCapturedAt)
  if (!Number.isFinite(eventAt)) return undefined
  return {
    pool: 'material',
    contentKind: 'link',
    text: hotTopicFactLineOf(tag, item.rank, item.discussingCount),
    title: tag,
    url,
    sourceKind: 'analysis',
    sourceRef: `square-hot-topic:${slug}`,
    sourceLabel: tag,
    eventAt,
    submittedBy: 'zodiac-monkey',
    providerKind: 'agent',
    // 与 worthy 同一把：同一话题终身只有一条候选。
    idempotencyKey: `hot-topic:${slug}`
  }
}

/** 后到 worthy 解读的补写正文（§18.2）：事实行 + 解读原话 +（有）发帖理由。 */
export function worthyEnrichedTextOf(item: PostCandidateSourceWorthyItem): string | undefined {
  if (worthyCandidateOf(item) === undefined) return undefined
  const interpretation = item.interpretation ?? ''
  const postReason = item.postReason?.trim() ?? ''
  const factLine = hotTopicFactLineOf(item.topicTag.trim(), item.rank, item.discussingCount)
  return postReason === ''
    ? `${factLine}\n\n${interpretation}`
    : `${factLine}\n\n${interpretation}\n\n${postReason}`
}

/** 热点 worthy 单条映射（PRD v22 §2.10 / §9.6）：缺 interpretedAt/interpretation 或身份字段的条跳过。 */
export function worthyCandidateOf(item: PostCandidateSourceWorthyItem): Record<string, unknown> | undefined {
  const slug = item.slug.trim()
  const tag = item.topicTag.trim()
  const url = item.topicUrl.trim()
  const interpretation = item.interpretation ?? ''
  const interpretedAt = item.interpretedAt?.trim() ?? ''
  if (slug === '' || tag === '' || url === '' || interpretation.trim() === '' || interpretedAt === '') return undefined
  const eventAt = Date.parse(interpretedAt)
  const postReason = item.postReason?.trim() ?? ''
  // 解读原话；有 postReason 时原样附在后面（不重写、不加解释）。
  const text = postReason === '' ? interpretation : `${interpretation}\n\n${postReason}`
  return {
    pool: 'material',
    contentKind: 'link',
    text,
    title: tag,
    url,
    sourceKind: 'analysis',
    sourceRef: `square-hot-topic:${slug}`,
    sourceLabel: tag,
    ...(Number.isFinite(eventAt) ? { eventAt } : {}),
    submittedBy: 'zodiac-monkey',
    providerKind: 'agent',
    // 产品定稿：同一话题终身一次（不随 interpretedAt 巡榜重判再入池）。
    idempotencyKey: `hot-topic:${slug}`
  }
}

/** 博主帖单条映射（PRD v22 §2.10 / §9.6）：unreadable/空正文跳过；pool 暂保持 view 等用户拍板。 */
export function bloggerCandidateOf(post: PostCandidateSourceBloggerPost): Record<string, unknown> | undefined {
  if (post.textState === 'unreadable') return undefined
  const text = post.text
  const id = post.id.trim()
  const handle = post.handle.trim()
  const url = post.url.trim()
  if (id === '' || handle === '' || url === '' || text.trim() === '') return undefined
  const atHandle = handle.startsWith('@') ? handle : `@${handle}`
  const published = Date.parse(post.postedAt)
  return {
    pool: 'view',
    contentKind: 'link',
    title: `${atHandle} 的博主帖（观点）`,
    text,
    url,
    sourceKind: 'external',
    sourceRef: `x-post:${id}`,
    sourceLabel: atHandle,
    ...(Number.isFinite(published) ? { sourcePublishedAt: published } : {}),
    submittedBy: 'zodiac-monkey',
    providerKind: 'agent',
    idempotencyKey: `x-post:${id}`
  }
}

/** 新闻素材单条映射（PRD v22 §2.10.3 / §9.7）：title/text 缺失跳过；confirmation 不进候选字段。 */
export function newsCandidateOf(item: PostCandidateSourceNewsMaterial): Record<string, unknown> | undefined {
  const itemId = item.itemId.trim()
  const title = item.title.trim()
  const text = item.text.trim()
  if (itemId === '' || title === '' || text === '') return undefined
  const url = item.url?.trim() ?? ''
  const sourceLabel = (item.sourceName?.trim() ?? '') === '' ? title : item.sourceName!.trim()
  const published = item.publishedAt === undefined ? Number.NaN : Date.parse(item.publishedAt)
  return {
    pool: 'material',
    contentKind: url === '' ? 'text' : 'link',
    title,
    text,
    ...(url === '' ? {} : { url }),
    sourceKind: 'news',
    sourceRef: itemId,
    sourceLabel,
    ...(Number.isFinite(published) ? { sourcePublishedAt: published } : {}),
    ...(item.eventKey === undefined || item.eventKey.trim() === '' ? {} : { eventKey: item.eventKey.trim() }),
    submittedBy: 'zodiac-monkey',
    providerKind: 'agent',
    idempotencyKey: `news:${itemId}`
  }
}
