/**
 * 发帖看板的**状态与记录契约**（设计 §2.1、§5.34、§5.37）。
 *
 * 两条纪律，改这个文件之前先读：
 * 1. **数据层 10 个值、界面只见七态**：数据层留 `ready`（已过审待发）与三种归档，界面一律经
 *    `toBoardState()` 投影——**不许把原始值透到屏幕上**（用户 2026-12-10 拍）。
 * 2. **`returned` 不是状态**（用户 2026-12-06）：退回是一次迁移，状态回 `writing`，
 *    「退过几次、什么码」只记在审稿轮次。所以这个闭集里没有它，也不许加回来。
 */

/** 数据层状态（`publish_post.state`）。10 个，逐字对应库里的 CHECK。 */
export const publishPostStates = [
  'proposed', 'selected', 'writing', 'review', 'ready',
  'published', 'postmortem', 'expired', 'rejected', 'discarded'
] as const
export type PublishPostState = (typeof publishPostStates)[number]

/** 界面可见态闭集：在编 / 在审 / 成稿 / 已发 + 归档态。任何读口对外只许出现这些值。 */
export const publishBoardStates = [
  'candidate', 'selected', 'drafting', 'reviewable', 'ready', 'published', 'retrospected', 'not-published'
] as const
export type PublishBoardState = (typeof publishBoardStates)[number]

/**
 * 唯一出口：数据层状态 → 界面七态。
 *
 * `review` 投成 `reviewable`；`ready`（终审已过、待用户点发送）单独投成 `ready`（成稿）。
 */
export function toBoardState(state: PublishPostState): PublishBoardState {
  switch (state) {
    case 'proposed': return 'candidate'
    case 'selected': return 'selected'
    case 'writing': return 'drafting'
    case 'review':
      return 'reviewable'
    case 'ready': return 'ready'
    case 'published': return 'published'
    case 'postmortem': return 'retrospected'
    case 'expired':
    case 'rejected':
    case 'discarded': return 'not-published'
  }
}

/** 每条尝试的结果三态（没有回执永远说「结果不明」，不许写已发送）。 */
export const publishAttemptResults = ['sent', 'failed', 'unconfirmed'] as const
export type PublishAttemptResult = (typeof publishAttemptResults)[number]

export type PublishEvidenceInput = Readonly<{
  kind: 'fact' | 'quote'
  /** 正文里那个 figure token 的 id（`fact` 必填）。 */
  tokenRef?: string
  refId: string
  asOf?: number
  snapshotId?: string
  snapshotHash?: string
  scoredAt?: number
  quote?: string
  readerEntered?: 0 | 1
}>

export type AppendVersionInput = Readonly<{
  postId: string
  version: number
  title: string
  bodyJson: string
  bodyText: string
  contentHash: string
  evidence?: readonly PublishEvidenceInput[]
  segmentPositionsJson?: string
  personaSentencePos?: number
  aiFlavorHitsJson?: string
  hookPoint?: string
  judgment?: string
  opinionSourceJson?: string
  counterEvidenceJson?: string
  invalidation?: string
  personaText?: string
  personaJson?: string
  /** 实际写这一段的是哪个写手（`publish-writer-xxx`）；巳蛇自己写就留空。 */
  writer?: string
  /** 1＝写手没回/超时/分段失败，退回巳蛇写的。 */
  writerFallback?: 0 | 1
  origin: 'writer' | 'republish' | 'reader-edit' | 'chat-paste'
  editor: 'writer' | 'reader'
  now?: number
}>

export type CreatePostInput = Readonly<{
  id: string
  state?: PublishPostState
  originKind: 'news' | 'hot-topic' | 'reader' | 'candidate'
  originRef?: string
  /** 入口快照：圈子与标的（触发源带了就用，没带巳蛇判一次后落这里，之后只读不重判）。 */
  circle?: string
  symbols?: readonly string[]
  audienceText?: string
  /** 一帖一群：建成的群名；没建成留空（帖子照发，`groupFallback=1`）。 */
  groupName?: string
  groupFallback?: 0 | 1
  draftSource?: 'board' | 'chat-paste'
  now?: number
}>

export type PublishEvidenceView = Readonly<{
  seq: number
  kind: 'fact' | 'quote'
  tokenRef?: string
  refId: string
  asOf?: number
  snapshotHash?: string
  quote?: string
}>

export type PublishPostSummary = Readonly<{
  postId: string
  /** 这一单建成的群名（没有就 undefined，不是空串）。 */
  groupName?: string
  /** 这一单建成的群的 id（2026-12-13）：读群原文用 id 才不怕重名；没有就 undefined。 */
  groupRoomId?: string
  groupFallback: 0 | 1
  state: PublishPostState
  /** 界面七态（唯一出口的返回值，不许自己算）。 */
  boardState: PublishBoardState
  currentVersion: number
  title?: string
  originRef?: string
}>

export type PublishPostView = PublishPostSummary & Readonly<{
  /** 该单主内容候选 id（仅候选起单 originKind='candidate' 时给出；频道直起/旧单没有）。 */
  primaryCandidateId?: string
  /** 最近更新时间（ms，additive，S1 详情读口用）；旧调用方可不读。 */
  updatedAt?: number
  /** 当前版本正文的 Unicode 码点字数（服务侧算一次，必带；界面不自己算）。 */
  bodyChars: number
  audienceText?: string
  version: Readonly<{
    version: number
    title: string
    bodyText: string
    contentHash: string
    personaText?: string
    personaJson?: string
    personaSentencePos?: number
    writer?: string
    writerFallback: 0 | 1
    judgment?: string
    hookPoint?: string
  }>
  evidence: readonly PublishEvidenceView[]
}>

export type PublishAttemptView = Readonly<{
  postId: string
  version: number
  channelId: string
  attemptNo: number
  result: PublishAttemptResult
  failureCode?: string
  externalMessageId?: string
  sentAt?: number
  at: number
}>
