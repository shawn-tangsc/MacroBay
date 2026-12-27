/**
 * 「生成帖子」按钮的运行入口注册处（2026-12-13）。
 *
 * 为什么是注册位而不是平台自己实现：素材在新闻库、成员与留痕口径在巳蛇那条线（产品侧），
 * 平台只负责把按钮的 IPC 转发给产品注册的 runner；没注册就如实回「未接线」，不假装跑过。
 */
/**
 * 一次「生成帖子」要写的素材（读者引用那条的标题 + 正文原文）。
 *
 * 频道那条路（`generate_post` 工具）**必须显式给**：不猜、不自己挑一条新闻；
 * 殿里那颗按钮不给（`runner()`），仍按本线原口径取新闻库里最新一条。
 */
/**
 * 这一单来自候选池时，巳蛇挑中的候选原文与各自 `userRequest`（逐字，不摘要不改写）：
 * 进群开场词与记录 payload；9 棒步骤表不变（§9.32）。没有候选来源（旧 generate_post/按钮）不传。
 */
export type PostGenerationSeedCandidate = Readonly<{
  candidateId: string
  pool: 'material' | 'view'
  /** 在本单里的位置：主素材 / 补充素材 / 观点。 */
  role: 'primary' | 'supplementary' | 'view'
  title?: string
  text: string
  url?: string
  userRequest?: string
  /** §9.11 起单时该热点候选的当前榜快照（只读补充；不可核时不出现）。 */
  hotTopicSnapshot?: PostGenerationHotTopicSnapshot
  /** §9.14 频道 A 原始素材：合成 id（channel:<uuid>），不是候选行。 */
  origin?: 'channel'
  /** §9.14 已过 gate 的候选：当前 gate accept 结论（起单时由 store 原样读出，不重算）。 */
  gateConclusion?: PostGenerationGateConclusion
  /** §9.45：候选来源（内部分析等；旧 seed 不带，additive）。 */
  sourceKind?: string
  sourceRef?: string
  sourceLabel?: string
  providerLabel?: string
}>

export type PostGenerationGateConclusion = Readonly<{
  canWrite: 'writable'
  validityKind: 'duration' | 'until_next_release' | 'none'
  validityHours?: number
  validUntil?: number
  reason?: string
  scoreTotal?: number
  scoreDims?: Readonly<{
    money: number
    figure: number
    drama: number
    timing: number
    evidence: number
    audience: number
  }>
  decidedAt?: number
}>

export type PostGenerationHotTopicSnapshot = Readonly<{
  slug: string
  rank?: number
  discussingCount?: number
  rankDelta?: number
  discussingDelta?: number
  rising?: boolean
  capturedAt?: string
}>

/** §9.60.1：发帖流程版本；缺省走业务默认（legacy-8），三棒 A/B 试跑显式传 three-step。 */
export type PostgenFlow = 'legacy-8' | 'three-step'

export type PostGenerationRequest = Readonly<{
  title: string
  body: string
  /** §9.60.1 additive：流程版本；缺省不动旧行为。 */
  flowVersion?: PostgenFlow
  /**
   * 读者引用那条的**素材 id**（2026-12-14 真机：id 一直在推送正文最末一行，之前没人解析，
   * 于是判读那一步永远「没有 item id」）。频道那条路从素材文本里取，取不到才空着；
   * 殿里那颗按钮不传。
   */
  itemId?: string
  /** 那条新闻的发布时间；拿不到就空着——**不拿推送发出时刻冒充**。 */
  publishedAt?: string
  /** 素材来源的如实说明（如「素材来自推送卡（标题为卡名）」）；没有就不传。 */
  materialNote?: string
  /**
   * 只有链接也能起单（用户 2026-12-14：「我甚至可能让你直接针对 x 上的某个帖子来」）：
   * 苍鳞按链接抓原文，记录写清来源与抓取时刻；抓不到如实写「读不到原文：原因」。
   */
  url?: string
  /** 素材来源三态（有 id 走 news、贴文本走 quoted、只给链接走 external）；不传按现有素材推。 */
  source?: 'news' | 'quoted' | 'external'
  /**
   * 读者这一轮的原话/附加要求（2026-12-14 用户：角度、字数、给谁看、别提什么都要传导）。
   * **原样**逐字带进任务说明：不摘要、不改写、不截断；没说不传（不写「无要求」占位）。
   */
  readerMessage?: string
  /**
   * 巳蛇从候选池挑出的素材/观点（S4）：候选 id、池、位置、原文、标题/链接与 `userRequest` 原话。
   * 只进开场词与记录；不改变 9 棒步骤表（§9.32）。没有候选来源时不传。
   */
  seedCandidates?: readonly PostGenerationSeedCandidate[]
  /**
   * 主内容来自哪个候选池（2026-12-24 §9.9 方案②）：缺省按 material；
   * view 表示主内容是观点/争议素材（非新闻），开场词与判读分支走观点路径。
   */
  originPool?: 'material' | 'view'
  /**
   * 单号出口（2026-12-13 用户：要能查「这单怎么样了」）：在**写第一条记录之前**回调，
   * 调用方拿它建「票据 → workKey」映射；不参与任何判定。
   */
  onStart?: (workKey: string) => void
}>

/** 进度口按单读出来的一版记录（只读；没有就是 undefined，不编）。 */
export type PostGenerationProgress = Readonly<{
  workKey: string
  /** mi_work_log 的 status：running / succeeded / failed。 */
  status: string
  /** 业务写的进展/结论一句（payload.detail 或终态 summary）。 */
  detail: string
  /** 业务终态判定：succeeded / failed / 其它（running 时等于 status）。 */
  settled: boolean
}>

let progressReader: ((workKey: string) => PostGenerationProgress | undefined) | undefined

/** 产品启动时注册只读 reader（按 workKey 取最新一版）；没注册就如实回查不到。 */
export function setPostGenerationProgressReader(next: ((workKey: string) => PostGenerationProgress | undefined) | undefined): void {
  progressReader = next
}

export function postGenerationProgressOf(workKey: string): PostGenerationProgress | undefined {
  return progressReader?.(workKey)
}

/** 用例用：清空注册。 */
export function forgetPostGenerationProgressReaderForTest(): void {
  progressReader = undefined
}

/**
 * 「这一单的留痕」（2026-12-15 用户：祖师爷要能报出每步都交了什么）——**只读**。
 *
 * 与进度口分开：进度口只回答「还在跑 / 失败 / 成了」，这里回答「这一单的每一版、每一步原文」。
 * 形状由产品侧给（它知道 payload 里有什么），平台只按单号取；没注册或查不到就是 undefined，不编。
 */
export type PostRecordView = Readonly<{
  /** 最新一版（record 里那一版）；没有就是 undefined。 */
  latest: Readonly<{
    revision: number
    status: string
    object: string
    at: string
    /** 每一轮的快照摘要（业务写的那句），原样。 */
    summary?: string
  }>
  /** 这条记录一共几版。 */
  versions: number
  /** 每一步：时刻 · 谁 · 交了什么（原文，不摘要）。 */
  steps: readonly Readonly<{ at: string; actor: string; name?: string; data: string }>[]
  /** 开工前各项（项名 → 原文）；没交就是 null（不拿正文反推）。 */
  prep?: Readonly<Record<string, string | null>>
  /** 审稿结论那几段（原文）。 */
  reviews?: readonly Readonly<{ kind: string; data: string }>[]
  /** 手机送达状态：业务写的那句（没有就缺席，不写「未知」）。 */
  delivery?: string
  /** §9.36.2 原文/素材包（pack 原样；旧单没有）。 */
  sourcePack?: Readonly<Record<string, unknown>>
}>

let recordReader: ((workKey: string) => PostRecordView | undefined) | undefined

/** 产品启动时注册只读 reader；没注册就如实回「查不到这一单」。 */
export function setPostRecordReader(next: ((workKey: string) => PostRecordView | undefined) | undefined): void {
  recordReader = next
}

export function postRecordOf(workKey: string): PostRecordView | undefined {
  return recordReader?.(workKey)
}

/** 用例用：清空注册。 */
export function forgetPostRecordReaderForTest(): void {
  recordReader = undefined
}

/**
 * 「按记录找单」（2026-12-15 真机：重启后票据表空了，祖师爷就「找不到群」）。
 *
 * 票据是进程内快路径，一重启就没了；**兜底必须落在持久记录里**：
 * ```
 * latest()          最近一单（按记录时间倒序）——不依赖内存票据
 * byGroup(query)    按群名找：全等 → 前缀 → 包含；多条命中由调用方列出来让用户指
 * recentGroups(n)   「能看到的群聊」= 最近的生成帖子群（群名 + 单号），不靠宿主 state
 * ```
 * 产品侧注册实现（它读 mi_work_log）；没注册就返回空，调用方如实说查不到。
 */
export type PostLookupEntry = Readonly<{ workKey: string; groupName: string; at: string }>

export type PostLookup = Readonly<{
  latest: () => string | undefined
  byGroup: (query: string) => readonly PostLookupEntry[]
  recentGroups: (limit: number) => readonly PostLookupEntry[]
}>

let postLookup: PostLookup | undefined

export function setPostLookup(next: PostLookup | undefined): void {
  postLookup = next
}

export function getPostLookup(): PostLookup | undefined {
  return postLookup
}

/** 用例用：清空注册。 */
export function forgetPostLookupForTest(): void {
  postLookup = undefined
}

/**
 * 「续单改稿」的目标（2026-12-15 用户拍 A）：把读者原话发回**原来那个群**。
 * 产品侧从记录 detailRef 投影 roomId 与写手名；没注册或查不到就是 undefined（如实说群不在了/查不到）。
 */
export type PostRevisionTarget = Readonly<{ roomId: string; roomName?: string; writerName: string; reviewerName?: string }>

let revisionTarget: ((workKey: string) => PostRevisionTarget | undefined) | undefined

export function setPostRevisionTargetReader(next: ((workKey: string) => PostRevisionTarget | undefined) | undefined): void {
  revisionTarget = next
}

export function postRevisionTargetOf(workKey: string): PostRevisionTarget | undefined {
  return revisionTarget?.(workKey)
}


/**
 * 续单运行时（2026-12-15 用户授权）：发完读者原话之后，在同一群里盯到审稿结论、
 * 写第 N+1 版。没注册就只发话、不假装会改（工具回执如实说明）。
 */
export type PostReviseRunner = (input: Readonly<{ workKey: string; feedback: string }>) => Promise<
  Readonly<{ ok: true; version: number }> | Readonly<{ ok: false; detail: string }>
>

let reviseRunner: PostReviseRunner | undefined

export function setPostReviseRunner(next: PostReviseRunner | undefined): void {
  reviseRunner = next
}

export function postReviseRunnerOf(): PostReviseRunner | undefined {
  return reviseRunner
}

/**
 * 续单改版**回频道**的三段（2026-12-15 用户拍 C：让祖师爷发，不让平台用通知顶）：
 * ```
 * ① revise_post 在频道回合里被调 → 记下这一单的 conversationKey（payload.reviseChannel）
 * ② 审过写第 N+1 版 → 平台只「唤醒」祖师爷，把单号与改后全文交给它
 * ③ 祖师爷调 publish_revision → 走频道迟到回复口投出（署名是频道那只 bot）
 * ```
 * 三个注册位都只在装配处接一次；没接就如实回「没接线」，不假装发过。
 */
export type RevisionChannelContext = Readonly<{ conversationKey: string }>

let revisionChannelRecorder: ((workKey: string, ctx: RevisionChannelContext) => void) | undefined

export function setPostRevisionChannelRecorder(next: ((workKey: string, ctx: RevisionChannelContext) => void) | undefined): void {
  revisionChannelRecorder = next
}

export function recordPostRevisionChannel(workKey: string, ctx: RevisionChannelContext): boolean {
  if (revisionChannelRecorder === undefined) return false
  revisionChannelRecorder(workKey, ctx)
  return true
}

/** 这一单「待发/已发」的改版草稿（publish_revision 读它）。 */
export type RevisionDraftView = Readonly<{
  workKey: string
  version: number
  title: string
  body: string
  conversationKey?: string
  /** 这一版已经投过（state='sent'）：重复调用直接回「已发过」。 */
  delivered: boolean
}>

let revisionDraftReader: ((workKey: string) => RevisionDraftView | undefined) | undefined

export function setPostRevisionDraftReader(next: ((workKey: string) => RevisionDraftView | undefined) | undefined): void {
  revisionDraftReader = next
}

export function postRevisionDraftOf(workKey: string): RevisionDraftView | undefined {
  return revisionDraftReader?.(workKey)
}

/** 频道投递（装配处用迟到回复口接）；sourceId 带版本号，同一版重放不重发。 */
export type RevisionChannelSender = (input: Readonly<{
  conversationKey: string
  text: string
  sourceId: string
}>) => Promise<Readonly<{ state: string; reason?: string }>>

let revisionChannelSender: RevisionChannelSender | undefined

export function setPostRevisionChannelSender(next: RevisionChannelSender | undefined): void {
  revisionChannelSender = next
}

export function sendRevisionToChannel(input: Parameters<RevisionChannelSender>[0]): Promise<Readonly<{ state: string; reason?: string }>> | undefined {
  return revisionChannelSender?.(input)
}

/** 投递结果写回记录（delivery 是第二轴，不改终态）。 */
let revisionDeliveryRecorder: ((workKey: string, state: string, reason?: string) => void) | undefined

export function setPostRevisionDeliveryRecorder(next: ((workKey: string, state: string, reason?: string) => void) | undefined): void {
  revisionDeliveryRecorder = next
}

export function recordPostRevisionDelivery(workKey: string, state: string, reason?: string): void {
  revisionDeliveryRecorder?.(workKey, state, reason)
}

/** 用例用：清空注册。 */
export function forgetPostRevisionTargetReaderForTest(): void {
  revisionTarget = undefined
}

export type PostGenerationRunner = (input?: PostGenerationRequest) => Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>

let runner: PostGenerationRunner | undefined

/** 产品启动时调一次；重复注册以后一次为准。 */
export function setPostGenerationRunner(next: PostGenerationRunner | undefined): void {
  runner = next
}

export function postGenerationRunner(): PostGenerationRunner | undefined {
  return runner
}

/** 用例用：清空注册。 */
export function forgetPostGenerationRunnerForTest(): void {
  runner = undefined
}
