import type { BloggerFeedQuery, BloggerFeedView } from './bloggerPosts'
import type { HotTopicMomentum } from './squareHotTopics'
import type { EnsureHotTopicProofInput, EnsureHotTopicProofResult, HotTopicProof } from './hotTopicProof'

/**
 * 申猴 → 巳蛇 候选来源读口（§9.6 / §9.7，2026-12-24）：热点 worthy + 白名单博主帖全量 + 已判读新闻素材。
 *
 * 只读 intelligence 自己的热点榜 / 博主帖读口 / `news_material`（并 join 自己的 `news_sentiment` /
 * `news_document` 取标题、来源、发布时间、链接）；不走交接单 / `lead` / 读者推送稿（E5）。
 * we-media 经 `ports.readPorts.get('intelligence')` 晚取同一个对象，不在自己那边读 intelligence 的库表。
 */

/** 申猴已判值得发帖、且解读已完成的一条热点话题（给发帖线做候选素材）。 */
export type WorthyTopicItem = HotTopicMomentum & Readonly<{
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
  /** 已 proven 的数据证明（#85）：worthy/解读补写必须保留证明。 */
  proof?: HotTopicProof
  /** proof 是否满足 proven+eligible（仍在榜/≤24h/非旧已推）；仅新候选 submit 需要。 */
  proofEligible?: boolean
}>

/**
 * 当前榜只读（§9.11，2026-12-24）：给候选上下文现场复核「现在还热不热」用。
 * 每条是当前榜**有市场信息的话题**（`marketInfo === true`；false 与未判都不返回，保留原榜 rank），
 * 不只 worthy，带势能字段 + postWorthy?/postReason?/interpretedAt?，
 * **不带 `interpretation` 全文**（原文在候选里）。
 */
export type HotTopicBoardItem = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  rankPrev?: number
  rankDelta?: number
  discussingCount?: number
  discussingPrev?: number
  discussingDelta?: number
  seenCount: number
  newlyListed: boolean
  rising: boolean
  importance?: number
  eventKind?: string
  postWorthy?: boolean
  postReason?: string
  interpretedAt?: string
}>

export type HotTopicBoardResult =
  | Readonly<{
    state: 'available'
    capturedAt: string
    /** 旧榜（超过 90 分钟沿用上限）照实返回 `stale=true`，由读方按不可核处理。 */
    stale: boolean
    items: readonly HotTopicBoardItem[]
  }>
  | Readonly<{ state: 'empty'; cause: 'not-captured' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type WorthyTopicsResult =
  | Readonly<{
    state: 'available'
    capturedAt: string
    /** 旧榜仍返回 items，但 `stale=true`：读方据此跳过，不拿旧榜当新榜。 */
    stale: boolean
    items: readonly WorthyTopicItem[]
  }>
  | Readonly<{ state: 'empty'; cause: 'not-captured' | 'no-worthy' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/** 申猴已判读并落 `news_material` 的一条新闻素材（§9.7；`confirmation` 为原值，缺行不出现）。 */
export type NewsCandidateMaterial = Readonly<{
  itemId: string
  /** 中文标题优先（`title_zh` 有则用、无则原题）；都没有就不送这条。 */
  title: string
  /** 判读事实句 `fact_text`，缺则 `interpretation_fact`；两者皆空不送（不拿标题冒充正文）。 */
  text: string
  /** `news_document.url`；没有这条文档就不出现。 */
  url?: string
  sourceId: string
  /** 来源注册表里的显示名；查不到就不出现（不拿 sourceId 冒充名字）。 */
  sourceName?: string
  publishedAt?: string
  /** 判读侧 `source='interpretation'` 行里最新的 `at`。 */
  judgedAt: string
  /** `news_material` 里的确认状态原值（official / multi-source / rumor）；没有该行就不出现。 */
  confirmation?: string
  /** 最新判定的 `news_sentiment.story_key`（归并键）；没有就不出现（不编）。 */
  storyKey?: string
  /**
   * 申猴稳定给的 `monkey:<storyKey>`（与交接记录同一格式）；只在有 `storyKey` 时带出，
   * 没有就不出现（不拿 `monkey:item:<itemId>` 猜）。只作上下文线索，不当硬去重键。
   */
  eventKey?: string
}>

export type NewsMaterialsQuery = Readonly<{
  /** 发布时间（`publishedAt`）窗口起点（ISO）；缺省不按时间筛。 */
  since?: string
  /** 游标：上一页最后一条的 `(judgedAt, itemId)`，按 judgedAt desc, itemId desc 取下一页。 */
  cursor?: string
  limit?: number
}>

export type NewsMaterialsFeed =
  | Readonly<{
    state: 'available'
    items: readonly NewsCandidateMaterial[]
    nextCursor?: string
  }>
  | Readonly<{ state: 'empty'; cause: 'no-judged' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/**
 * 新上榜热点（§13）：首次抓到即在账本里，不要求 worthy/解读/分类完成。
 * 给巳蛇用于「新热点全量先入池」，不看 notified_at（手机推送失败不饿死巳蛇）。
 */
export type PostCandidateSourceNewHotTopicItem = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  /** 首次抓到的时刻（UTC ISO）。 */
  firstCapturedAt: string
  /** 已 proven 且 eligible 的数据证明（#85）；读口只返回带 proof 的行。 */
  proof?: HotTopicProof
}>

export type NewHotTopicsQuery = Readonly<{
  /** 首次抓到时刻的下界（ISO）；缺省近 24 小时。 */
  since?: string
  /** 默认与上限都是 50。 */
  limit?: number
}>

export type NewHotTopicsFeed =
  | Readonly<{ state: 'available'; items: readonly PostCandidateSourceNewHotTopicItem[] }>
  | Readonly<{ state: 'empty'; cause: 'no-new-topics' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/** 博主帖「信息价值」状态（r55 §十二 / 设计 §4.5）：给巳蛇候选撤下用；未判/未知 = `unjudged`。 */
export type BloggerPostValueState = 'keep' | 'drop' | 'unjudged'

export type BloggerPostValueStatesResult =
  | Readonly<{
    state: 'available'
    /** 键是调用方传入的 ref（`x-post:<statusId>`）原样；未判/未知为 `unjudged`。 */
    values: Readonly<Record<string, BloggerPostValueState>>
    asOf: string
  }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type PostCandidateSourceReadPort = Readonly<{
  readWorthyTopics: () => Promise<WorthyTopicsResult>
  /** 当前榜有市场信息的话题 + 势能（不只 worthy；marketInfo!==true 不返回）；现场复核「现在还热不热」用；不碰交接/lead/推送。 */
  readHotTopicBoard: () => Promise<HotTopicBoardResult>
  /** 新上榜热点全量（默认近 24h、上限 50、firstCapturedAt 新→旧）；不读 notified_at。 */
  readNewHotTopics: (input?: NewHotTopicsQuery) => Promise<NewHotTopicsFeed>
  readBloggerPosts: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
  readNewsMaterials: (input?: NewsMaterialsQuery) => Promise<NewsMaterialsFeed>
  /** 博主帖信息价值状态（r55）：读价值库；读失败返回 `unavailable`，不当成「都没有」。 */
  readBloggerPostValueStates: (refs: readonly string[]) => Promise<BloggerPostValueStatesResult>
  /** 旧热点候选一次性补证口（#85，仅内部 we-media 旧候选回填；不进读者 UI）。 */
  ensureHotTopicProof?: (input: EnsureHotTopicProofInput) => Promise<EnsureHotTopicProofResult>
}>
