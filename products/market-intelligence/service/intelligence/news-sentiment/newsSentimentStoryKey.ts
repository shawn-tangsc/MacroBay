import type { NewsSentimentEntity } from '../schema/newsSentiment'

/**
 * 跨媒体归并键：**由实体集与 UTC 日桶确定性合成**，不让模型直接写键。
 *
 * 为什么不让模型写：同一个事件两次调用必然给出两种措辞（`us-midterm-elections` /
 * `midterms-2026`），直接当键时跨媒体归并**永远失败而且不报错**——我们以为在去重，其实一条都
 * 没并上。让模型只交「实体集」这个素材、由本函数合成键，就有了可判定性：同一份实体集跑两次
 * 必须得到同一个键。
 *
 * 为什么连边要「共享 ≥2 个实体，且至少 1 个是具体主体（人 / 机构 / 法案）」：只要求「至少 1 个
 * 不是资产」是不够的——两家交易所各自被盗的两条新闻会共享 `hack`（事件）与 `bitcoin`（资产），
 * 于是被并成一条。必须共享一个**能指名道姓的主体**才算同一件事：`binance` 与 `mercado bitcoin`
 * 不是，而同一场选举里共享的 `democrats` 是。
 *
 * 为什么用 UTC 日桶而不是滚动窗口：滚动窗口依赖处理顺序，重跑一次结果就变；这里的键必须能
 * 复跑。代价是跨零点的事件会被拆成两个键（漏并、多推一条）——按「宁可漏并，不可误并」接受。
 */
export type StoryKeyCandidate = {
  itemId: string
  publishedAt: string
  entities: readonly NewsSentimentEntity[]
  /** 来源：同源发布的报道优先并进同源那条（架构师 2026-12-02 §2 ③）。可缺省。 */
  sourceId?: string
  /** 已经落库的键。同一簇里先到的那条把键定下来，后来的报道沿用它，不再另起一个。 */
  storyKey?: string
}

/**
 * 同一天（UTC）内、同一簇的事件共用一个键。
 *
 * 键的锚点不是「发布时间最早」，而是**这条簇里第一个被评分出键的报道**：后到的报道沿用已落库的
 * 键。原因是一轮评分按最新优先处理——先评出来的是较晚发布的那条，如果锚在「发布时间最早」，
 * 紧接着被评的较早报道会另起一个键，同一件事就有了两个键（且先落库的那个永远改不回来）。
 * 先到先定、后来者沿用，才保证「一簇一个键」。
 *
 * 没有实体就返回 `undefined`：没有键就不推，这是契约里写死的开关，不许用标题或 URL 顶替。
 */
export function storyKeyOf(input: {
  itemId: string
  publishedAt: string
  entities: readonly NewsSentimentEntity[]
  /** 来源：同源优先并簇（`StoryKeyCandidate.sourceId` 同义）。 */
  sourceId?: string
  peers?: readonly StoryKeyCandidate[]
}): string | undefined {
  if (input.entities.length === 0) return undefined
  const bucket = utcDayBucket(input.publishedAt)
  if (!bucket) return undefined

  const members: StoryKeyCandidate[] = [{
    itemId: input.itemId,
    publishedAt: input.publishedAt,
    entities: input.entities,
    ...(input.sourceId === undefined ? {} : { sourceId: input.sourceId })
  }]
  for (const peer of input.peers ?? []) {
    if (peer.itemId === input.itemId) continue
    if (peer.entities.length === 0) continue
    if (utcDayBucket(peer.publishedAt) !== bucket) continue
    members.push(peer)
  }
  members.sort(byPublishedAt)

  const cluster = clusterOf(members, input.itemId)
  if (cluster.length === 0) return undefined
  // 已经落库的键优先：取簇里发布时间最早的那个已有键，保证后来者并入而不是另起。
  const existing = cluster
    .filter((member) => member.storyKey)
    .sort(byPublishedAt)
    .at(0)
  if (existing?.storyKey) return existing.storyKey
  return `story:${bucket}:${input.itemId}`
}

/**
 * 从归并键反解出锚点条目：`story:<UTC日>:<itemId>`。
 *
 * 格式只有这一处知识；条目 id 自己可能带冒号（`item-rss:guid:…`），所以只切前三段里的第二个分隔符，
 * 其余整段都是条目 id。不像这个键形的回答 `undefined`——调用方据此说「这条没有锚点」。
 */
export function itemIdOfStoryKey(storyKey: string): string | undefined {
  const prefix = 'story:'
  if (!storyKey.startsWith(prefix)) return undefined
  const rest = storyKey.slice(prefix.length)
  const separator = rest.indexOf(':')
  if (separator <= 0) return undefined
  const bucket = rest.slice(0, separator)
  const itemId = rest.slice(separator + 1)
  return bucket.length === 0 || itemId.length === 0 ? undefined : itemId
}

/** 与 `storyKey` 同源的连边判断，供用例与后续合并逻辑复用，避免第二份相似度实现。 */
export function sharesStoryEvent(
  left: readonly NewsSentimentEntity[],
  right: readonly NewsSentimentEntity[]
): boolean {
  const leftByName = new Set(left.map((entity) => `${entity.kind}:${entity.name}`))
  let shared = 0
  let sharedEvent = 0
  let sharedSubject = 0
  for (const entity of right) {
    if (!leftByName.has(`${entity.kind}:${entity.name}`)) continue
    shared += 1
    if (entity.kind === 'event') sharedEvent += 1
    // 币种与事件词都不指名：`hack` + `bitcoin` 能凑够两个，却是两家交易所的两件事。
    if (entity.kind === 'person' || entity.kind === 'org' || entity.kind === 'bill') sharedSubject += 1
  }
  // **「同一件事」先要「什么事」对得上**（架构师 2026-12-02 §2 ①）：共享一个事件词，再加一个具名主体。
  // 只共享人名/机构不够——同一家公司一天会出现在盘面综述、听证、间谍风波三条不相关的新闻里
  // （真实数据：nvidia + jensen huang 把三条不同事件并成一条故事，22 条并了一整天）。
  return shared >= 2 && sharedEvent >= 1 && sharedSubject >= 1
}

export const newsStoryMergePolicy = Object.freeze({
  /**
   * 相邻条目的最大间隔（架构师 2026-12-02 §2 ②）：与**簇的锚点**（最早那条）比，超过就另起一条。
   *
   * 只跟锚点比、不跟邻居比，是为了不让它链式传递：00:02→02:03→04:00 每一跳都「相邻」，
   * 但把它们串起来就是一整天一条故事——那正是这次要修的形状。
   * 代价写清楚：同一件事跨度超过 2 小时的两条报道会拆成两条故事、各出一条解读（宁可漏并）。
   */
  adjacencyWindowMs: 2 * 60 * 60 * 1000
})

/** `publishedAt` 的 UTC 日；不是合法时刻时返回 `undefined`（宁可不推，不猜日期）。 */
export function utcDayBucket(publishedAt: string): string | undefined {
  const parsed = Date.parse(publishedAt)
  if (!Number.isFinite(parsed)) return undefined
  return new Date(parsed).toISOString().slice(0, 10)
}

function byPublishedAt(left: StoryKeyCandidate, right: StoryKeyCandidate): number {
  if (left.publishedAt !== right.publishedAt) return left.publishedAt < right.publishedAt ? -1 : 1
  if (left.itemId === right.itemId) return 0
  return left.itemId < right.itemId ? -1 : 1
}

/**
 * 贪心成簇：按发布时间顺序，每条只与**簇的锚点**比邻近与实体边，同源优先并入。
 *
 * 为什么不是并查集：并查集会做传递合并，`A~B~C` 里 A 与 C 可以毫无关系，一整天就串成一条故事。
 * 锚点比较让「这一簇讲的是哪一刻的事」始终有唯一答案，也让结果与输入顺序无关（先排序）。
 */
function clusterOf(members: readonly StoryKeyCandidate[], itemId: string): StoryKeyCandidate[] {
  const ordered = [...members].sort(byPublishedAt)
  type Cluster = { anchor: StoryKeyCandidate; members: StoryKeyCandidate[] }
  const clusters: Cluster[] = []
  for (const member of ordered) {
    const publishedMs = Date.parse(member.publishedAt)
    const candidates = clusters.filter((cluster) => {
      const anchorMs = Date.parse(cluster.anchor.publishedAt)
      if (!Number.isFinite(publishedMs) || !Number.isFinite(anchorMs)) return false
      if (Math.abs(publishedMs - anchorMs) > newsStoryMergePolicy.adjacencyWindowMs) return false
      return sharesStoryEvent(cluster.anchor.entities, member.entities)
    })
    // 同源优先：同一来源写的同一件事，先并进同源那条；没有同源的再按锚点最早的那条。
    const sameSource = member.sourceId === undefined
      ? undefined
      : candidates.find((cluster) => cluster.anchor.sourceId !== undefined && cluster.anchor.sourceId === member.sourceId)
    const target = sameSource ?? candidates[0]
    if (target) target.members.push(member)
    else clusters.push({ anchor: member, members: [member] })
  }
  const home = clusters.find((cluster) => cluster.members.some((member) => member.itemId === itemId))
  return home?.members ?? []
}
