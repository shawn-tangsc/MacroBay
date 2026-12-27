/**
 * 申猴 → 巳蛇 候选来源读口（2026-12-24，§9.6）：热点 worthy 与白名单博主帖进候选池。
 *
 * 边界：we-media 不 import intelligence 实现、不直读 intelligence 的库表；由装配期经
 * `ports.readPorts.get('intelligence')?.postCandidateSourceReadPort` 晚取同一个读口对象。
 * 两者都只返回申猴自己的热点榜与博主帖读口结果，不碰交接单 / 线索 / 读者推送稿（E5）。
 * 本文件只声明 we-media 自己消费的读口结构，不 import intelligence 的契约类型。
 */
/** 申猴读口返回的数据证明投影（#85）；与 intelligence 读口结构兼容，不直引其类型。 */
export type PostCandidateSourceHotTopicProof = Readonly<{
  sourceName: string
  sourceUrl: string
  evidence: string
  evidenceKind: 'fetched-article' | 'search-snippet'
  /** UTC ISO。 */
  fetchedAt: string
  publishedAt?: string
}>

/** #85 旧热点候选一次性补证口入参（与 intelligence 读口结构兼容）。 */
export type PostCandidateSourceEnsureHotTopicProofInput = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  firstSeenAt: string
}>

/** #85 旧热点候选一次性补证口结果（与 intelligence 读口结构兼容）。 */
export type PostCandidateSourceEnsureHotTopicProofResult =
  | Readonly<{ state: 'proven'; proof: PostCandidateSourceHotTopicProof }>
  | Readonly<{ state: 'unproven' | 'exhausted' | 'filtered' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type PostCandidateSourceWorthyItem = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  importance?: number
  eventKind?: string
  interpretation?: string
  postReason?: string
  interpretedAt?: string
  // §9.11 势能信号（缺 prev 的字段不出现、不补 0；由申猴巡榜唯一实现给）
  seenCount?: number
  firstSeenAt?: string
  lastSeenAt?: string
  rankPrev?: number
  rankDelta?: number
  discussingPrev?: number
  discussingDelta?: number
  newlyListed?: boolean
  rising?: boolean
  /** #85 已 proven 的数据证明（worthy/解读补写保留证明并保序）。 */
  proof?: PostCandidateSourceHotTopicProof
  /** proof 是否 proven+eligible；无既有候选时仅 true 才允许 submit 新候选（旧候选补写忽略）。 */
  proofEligible?: boolean
}>

export type PostCandidateSourceHotTopicItem = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  importance?: number
  eventKind?: string
  postWorthy?: boolean
  postReason?: string
  interpretedAt?: string
  seenCount?: number
  firstSeenAt?: string
  lastSeenAt?: string
  rankPrev?: number
  rankDelta?: number
  discussingPrev?: number
  discussingDelta?: number
  newlyListed?: boolean
  rising?: boolean
}>

export type PostCandidateSourceHotTopicBoard =
  | Readonly<{
    state: 'available'
    capturedAt: string
    stale: boolean
    items: readonly PostCandidateSourceHotTopicItem[]
  }>
  | Readonly<{ state: 'empty'; cause: 'not-captured' | string }>
  | Readonly<{ state: 'unavailable'; reason?: string }>

export type PostCandidateSourceWorthyView =
  | Readonly<{
    state: 'available'
    capturedAt: string
    /** 旧榜仍返回 items，但 stale=true：we-media 跳过，不拿旧榜当新榜。 */
    stale: boolean
    items: readonly PostCandidateSourceWorthyItem[]
  }>
  | Readonly<{ state: 'empty'; cause: 'not-captured' | 'no-worthy' }>
  | Readonly<{ state: 'unavailable'; reason?: string }>

export type PostCandidateSourceBloggerPost = Readonly<{
  id: string
  handle: string
  displayName?: string
  /** §9.54 白名单显示名（可取/可缺；旧 feed/旧测试不带仍合法）。 */
  label?: string
  /** §9.54 白名单备注/简介（可选；无则省略，不编造）。 */
  description?: string
  postedAt: string
  url: string
  /** 原帖文本；textState='unreadable' 时为空串，不是「没有文字」。 */
  text: string
  textState: 'available' | 'unreadable'
  truncated?: boolean
}>

export type PostCandidateSourceBloggerQuery = Readonly<{
  asOf?: string
  window?: '24h' | '7d'
  limit?: number
  handle?: string
  itemId?: string
  /** 游标分页（按 postedAt desc, id desc）；仅 available 时给 nextCursor。 */
  cursor?: string
}>

export type PostCandidateSourceBloggerFeed =
  | Readonly<{
    state: 'available'
    asOf?: string
    generatedAt?: string
    items: readonly PostCandidateSourceBloggerPost[]
    nextCursor?: string
  }>
  | Readonly<{
    state: 'empty'
    asOf?: string
    generatedAt?: string
    cause: string
  }>
  | Readonly<{
    state: 'unavailable'
    asOf?: string
    generatedAt?: string
    reason?: string
  }>

/** §4.5 博主帖信息价值状态（申猴价值库读口给 we-media 的只读投影）。 */
export type PostCandidateSourceBloggerValueState = 'keep' | 'drop' | 'unjudged'

export type PostCandidateSourceBloggerValueStates =
  | Readonly<{
    state: 'available'
    values: Readonly<Record<string, PostCandidateSourceBloggerValueState>>
    asOf: string
  }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/** 申猴已判读并落 news_material 的新闻素材（§9.7）；confirmation 为原值（缺行不出现）。 */
export type PostCandidateSourceNewsMaterial = Readonly<{
  itemId: string
  title: string
  text: string
  url?: string
  sourceId: string
  sourceName?: string
  publishedAt?: string
  judgedAt: string
  confirmation?: string
  /** 申猴事件键/故事键（可选；只作上下文线索，不作硬幂等键）。 */
  storyKey?: string
  eventKey?: string
}>

export type PostCandidateSourceNewsMaterialsQuery = Readonly<{
  since?: string
  cursor?: string
  limit?: number
}>

export type PostCandidateSourceNewsMaterialsView =
  | Readonly<{
    state: 'available'
    items: readonly PostCandidateSourceNewsMaterial[]
    nextCursor?: string
  }>
  | Readonly<{ state: 'empty'; cause: 'no-judged' | string }>
  | Readonly<{ state: 'unavailable'; reason?: string }>

/** 新上榜热点（§13）：申猴账本内的全部新话题，不要求 worthy/解读/分类；只返回 marketInfo===true。 */
export type PostCandidateSourceNewHotTopicItem = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  /** 首次抓到的时刻（UTC ISO）。 */
  firstCapturedAt: string
  /** #85 已 proven 且 eligible 的数据证明。 */
  proof?: PostCandidateSourceHotTopicProof
}>

export type PostCandidateSourceNewHotTopicsQuery = Readonly<{
  /** 首次抓到时刻的下界（ISO）；缺省近 24 小时。 */
  since?: string
  /** 默认与上限都是 50。 */
  limit?: number
}>

export type PostCandidateSourceNewHotTopicsFeed =
  | Readonly<{ state: 'available'; items: readonly PostCandidateSourceNewHotTopicItem[] }>
  | Readonly<{ state: 'empty'; cause: 'no-new-topics' | string }>
  | Readonly<{ state: 'unavailable'; reason?: string }>

export type PostCandidateSourceReadPort = Readonly<{
  readWorthyTopics: () => Promise<PostCandidateSourceWorthyView>
  readBloggerPosts: (query?: PostCandidateSourceBloggerQuery) => Promise<PostCandidateSourceBloggerFeed>
  readNewsMaterials: (input?: PostCandidateSourceNewsMaterialsQuery) => Promise<PostCandidateSourceNewsMaterialsView>
  /** §9.11 当前热点榜（全部话题+势能信号；只读，不碰交接/lead/推送）。 */
  readHotTopicBoard?: () => Promise<PostCandidateSourceHotTopicBoard>
  /** §13 新上榜热点账本（全部新话题；默认近 24h、上限 50；只返回 marketInfo===true）。 */
  readNewHotTopics?: (input?: PostCandidateSourceNewHotTopicsQuery) => Promise<PostCandidateSourceNewHotTopicsFeed>
  /** §4.5 博主帖价值状态（x-post:<id> → keep/drop/unjudged）；读不到返回 unavailable，不当成都没有。 */
  readBloggerPostValueStates?: (refs: readonly string[]) => Promise<PostCandidateSourceBloggerValueStates>
  /** r55 §6.3 博主帖高增速提醒（intelligence 的 triggered 账本投影；只读，不新建候选/不自动生成）。 */
  readBloggerGrowthAlerts?: (input: PostCandidateSourceBloggerGrowthAlertsQuery) => Promise<PostCandidateSourceBloggerGrowthAlertsView>
  /** #85 旧热点候选一次性补证口（intelligence 幂等复用同一 proof）。 */
  ensureHotTopicProof?: (
    input: PostCandidateSourceEnsureHotTopicProofInput
  ) => Promise<PostCandidateSourceEnsureHotTopicProofResult>
}>

export type PostCandidateSourceBloggerGrowthAlert = Readonly<{
  postKey: string
  postId: string
  handle: string
  url: string
  postedAt: string
  speedPerHour: number
  ageBand: string
  thresholdPerHour: number
  t0ObservedAt: string
  t1ObservedAt: string
  triggeredAt: string
}>

export type PostCandidateSourceBloggerGrowthAlertsQuery = Readonly<{
  channel: 'we-media'
  since?: string
}>

export type PostCandidateSourceBloggerGrowthAlertsView =
  | Readonly<{ state: 'available'; alerts: readonly PostCandidateSourceBloggerGrowthAlert[]; asOf: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>

let currentSourcePort: PostCandidateSourceReadPort | undefined

export function registerPostCandidateSourceReadPort(port: PostCandidateSourceReadPort | undefined): void {
  currentSourcePort = port
}

/** 没登记＝读不到（同步作业按 unavailable 处理并记 warn，不写任何候选）。 */
export function currentPostCandidateSourceReadPort(): PostCandidateSourceReadPort | undefined {
  return currentSourcePort
}
