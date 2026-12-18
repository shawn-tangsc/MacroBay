import type { NewsSentimentEntity, NewsSentimentEventKind } from '../schema/newsSentiment'

/**
 * 跨媒体归并键：**由实体集与 UTC 日桶确定性合成**，不让模型直接写键。
 *
 * 为什么不让模型写：同一个事件两次调用必然给出两种措辞（`us-midterm-elections` /
 * `midterms-2026`），直接当键时跨媒体归并**永远失败而且不报错**——我们以为在去重，其实一条都
 * 没并上。让模型只交「实体集」这个素材、由本函数合成键，就有了可判定性：同一份实体集跑两次
 * 必须得到同一个键。
 *
 * 为什么连边要「共享 ≥2 个实体 + 至少 1 个具体主体（人 / 机构 / 法案）+ 两边事件类别相同」：
 * 只要求「至少 1 个不是资产」不够——两家交易所各自被盗的两条新闻会共享 `bitcoin`（资产），
 * 于是被并成一条。必须共享一个**能指名道姓的主体**才算同一件事：`binance` 与 `mercado bitcoin`
 * 不是，而同一场选举里共享的 `democrats` 是。
 *
 * **「同一件事」现在靠闭集事件类别（`eventKind`）判，不再靠实体里的自由短语**（架构师
 * 2026-12-02 审计阻断 1）：`event` 实体的取值是模型自由写的（`hearing` / `congressional hearing`），
 * 用它比字面等于把键的稳定性押在措辞上。实体里的 `event` 保留入库供展示，**不再参与连边**；
 * 两边 `eventKind` 相同且都不是 `other` 才算同一个事件类别。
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
  /** 事件类别（闭集）；缺席按 `other` 处理，不参与连边。 */
  eventKind?: NewsSentimentEventKind
  /**
   * 已经落库的键。**簇内发布时间最早的那条**（同刻按条目 id）把键定下来，后来的报道沿用它，
   * 不再另起一个。
   *
   * 2026-12-02 更正：这里原写「先到的那条定键」，但实现早就改成「最早发布 + 贪心成簇」——
   * 先评出来的是较晚发布的那条，若按先到定键，紧接着被评的较早报道会另起一个键，
   * 同一件事就有两个键。注释现在与实现一致。
   */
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
  eventKind?: NewsSentimentEventKind
  peers?: readonly StoryKeyCandidate[]
}): string | undefined {
  if (input.entities.length === 0) return undefined
  const bucket = utcDayBucket(input.publishedAt)
  if (!bucket) return undefined

  const members: StoryKeyCandidate[] = [{
    itemId: input.itemId,
    publishedAt: input.publishedAt,
    entities: input.entities,
    ...(input.sourceId === undefined ? {} : { sourceId: input.sourceId }),
    ...(input.eventKind === undefined ? {} : { eventKind: input.eventKind })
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
 *
 * 也认条目级去重键 `item:<itemId>`（没有归并键的新闻，2026-12-16）：两类键都指向一条新闻，
 * 调用方只关心「是哪条」。
 */
export function itemIdOfStoryKey(storyKey: string): string | undefined {
  if (storyKey.startsWith('item:')) {
    const itemId = storyKey.slice('item:'.length)
    return itemId.length > 0 ? itemId : undefined
  }
  const prefix = 'story:'
  if (!storyKey.startsWith(prefix)) return undefined
  const rest = storyKey.slice(prefix.length)
  const separator = rest.indexOf(':')
  if (separator <= 0) return undefined
  const bucket = rest.slice(0, separator)
  const itemId = rest.slice(separator + 1)
  return bucket.length === 0 || itemId.length === 0 ? undefined : itemId
}

/** 连边判断要的两样：实体集与闭集事件类别（`StoryKeyCandidate` 的子集）。 */
export type StoryEventComparable = Readonly<{
  entities: readonly NewsSentimentEntity[]
  eventKind?: NewsSentimentEventKind
}>

/** 与 `storyKey` 同源的连边判断，供用例与后续合并逻辑复用，避免第二份相似度实现。 */
export function sharesStoryEvent(left: StoryEventComparable, right: StoryEventComparable): boolean {
  // 闭集外的取值在解析处已经归 `other`；这里再兜一次，调用方传字面量也不会意外连边。
  const leftKind = left.eventKind ?? 'other'
  const rightKind = right.eventKind ?? 'other'
  // 「同一件事」先要「什么事」对得上：类别相同、且都不是「归类不了」。`other` 之间不连边——
  // 否则所有归类不了的新闻会互相并成一条。
  if (leftKind === 'other' || leftKind !== rightKind) return false
  const leftByName = new Set(left.entities.filter((entity) => entity.kind !== 'event').map((entity) => `${entity.kind}:${entity.name}`))
  let shared = 0
  let sharedSubject = 0
  for (const entity of right.entities) {
    // 自由短语 `event` 不参与连边（见文件头注）：它只入库供展示。
    if (entity.kind === 'event') continue
    if (!leftByName.has(`${entity.kind}:${entity.name}`)) continue
    shared += 1
    // 币种不指名：只共享 `bitcoin` 的两条新闻可以是毫不相干的两件事。
    if (entity.kind === 'person' || entity.kind === 'org' || entity.kind === 'bill') sharedSubject += 1
  }
  return shared >= 2 && sharedSubject >= 1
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
      return sharesStoryEvent(cluster.anchor, member)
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
