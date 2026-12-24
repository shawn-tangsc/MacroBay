import type { AnalysisConclusionDirection } from './marketAnalysisContracts'
import type { NewsAudienceGroups } from './newsAudience'

/**
 * 新闻线（R39 C）的内部契约。
 *
 * `schemaVersion` **按 kind 各自编号**：它和市场的 3 不是一个序列，读侧按
 * `(analysisKind, schemaVersion)` 解释，不比较两个数的大小。
 *
 * 读者只看得到三段正文（抽屉只读 `conclusion.summary / change / causalChain`），
 * 这里的 `what / reading / outlook` 是服务侧自用契约：校验、审计、将来换渲染都靠它，
 * 但不进渲染层。落库映射由 `toSummaryParagraphs(record)` 一个函数完成。
 */
export type NewsInterpretationStance = 'bullish' | 'bearish' | 'neutral'

/**
 * 事件发生时间（用户 2026-12-07）：段 1 第二行说的是「新闻里那件事什么时候发生」，
 * **不是新闻发布时间**——发布时间在原文链接里就有。
 *
 * `text` 是从正文里读到的**原文表述**（如「据称在本周四」），必填；`instant` 是能确定换算时
 * 才给的规范 UTC 时刻（可选）。换算不确定时只留原文——代码不猜。
 */
export type NewsInterpretationEventTime = Readonly<{
  text: string
  instant?: string
}>
export type NewsInterpretationCheckEffect = 'supports' | 'contradicts' | 'unrelated'
export type NewsInterpretationVerdict = NewsInterpretationCheckEffect
export type NewsInterpretationGapItem = 'amount' | 'symbol' | 'time' | 'market-data'
export type NewsInterpretationGapState = 'not-yet' | 'source-empty' | 'unreadable'
export type NewsInterpretationRefKind = 'calendar' | 'fact'

export type NewsInterpretationCheck = Readonly<{
  evidenceRefId: string
  effect: NewsInterpretationCheckEffect
  /** 读者读到的读数句；`observedAtText` 原串必须出现在这句里（第二段由它拼成）。 */
  statement: string
}>

export type NewsInterpretationWatchRef = Readonly<{
  refKind: NewsInterpretationRefKind
  /** factRef（事实）或日历事实的 factId；校验时必须在快照里指得到。 */
  ref: string
}>

export type NewsInterpretationInvalidation =
  | Readonly<{ refKind: 'fact'; factId: string }>
  | Readonly<{ refKind: 'instant'; at: string }>

/**
 * 要不要转深评（Chief 2026-12-12 派工；深评选题包的硬前置）。
 *
 * 模型只答是/否：答「是」时带一句 ≤20 字理由（超了在落库前截断），答「否」时不带理由；
 * 答不成是/否（说不清、答别的）就**整个字段缺席**——不编理由、也不默认成「否」。
 * 转不转、什么时候转由下游（深评选题包）定，这一格只记申猴自己的判断。
 */
export type NewsInterpretationDeepReview =
  | Readonly<{ transfer: true; reason?: string }>
  | Readonly<{ transfer: false }>

/**
 * 权重评分（与 `newsSentimentMagnitude.NewsMagnitude` 同形；契约层不 import 服务层）。
 * 申猴第一问产出的清单五项、代码折算的 score/magnitude，以及 systemic / sensitivity。
 */
export type NewsInterpretationMagnitude = Readonly<{
  s1?: number
  s2?: number
  s3?: number
  s4?: number
  s5?: number
  score?: number
  magnitude?: number
  systemic?: boolean
  sensitivity?: 'high' | 'medium' | 'low'
  s1Reason?: string
  s2Reason?: string
  s3Reason?: string
  s4Reason?: string
  s5Reason?: string
  /** 第一问顺手判出的 13 类事件类（S4，2026-12-24）：只作分类与交接候选输入，不进分数。 */
  eventKind?: string
  /** 关注相关度 0–10（r57 P1-3，2026-12-25）：仅关注画像启用时第一问给出；缺席 = 未判/未启用，不补 0。 */
  interestRelevance?: number
}>

/** 申猴对这条新闻的确认状态（E1，2026-12-24）：原值三态，缺席 = 未判。 */
export type NewsInterpretationConfirmation = 'official' | 'multi-source' | 'rumor'

export type NewsInterpretationGap = Readonly<{
  item: NewsInterpretationGapItem
  state: NewsInterpretationGapState
  /** 读者读到的「缺哪一项、何时能判断」；第二段由它补一句。 */
  note?: string
}>

export type NewsInterpretationRecord = Readonly<{
  analysisKind: 'news'
  schemaVersion: 1
  id: string
  runId: string
  itemId: string
  createdAt: string
  proseLanguage?: 'zh-CN' | 'en-US'
  what: Readonly<{
    /** 触发这条解读的新闻证据：必须等于快照触发指针的 evidenceRefId。 */
    evidenceRefId: string
    /**
     * 「谁」。**新闻线目前恒为空串**（2026-12-12 用户拍定）：模型只答一句「发生了什么」，
     * 主体就在那句里、也在标题里；不为这一个字段再加一问、多一次调用。
     * 读侧规则：详情页「这条新闻是什么」一块按 `action` 画，`actor` 空不影响这一块出现；
     * 别把它当成「数据缺失」去隐藏整块。
     */
    actor: string
    /** 「做了什么」——这一块真正上屏的那一句。 */
    action: string
    whyRelated: string
    stance: NewsInterpretationStance
    /** 正文里事件什么时候发生；正文没写就不给（界面印「新闻未写明事件发生时间」）。 */
    eventTime?: NewsInterpretationEventTime
  }>
  reading: Readonly<{
    checks: readonly NewsInterpretationCheck[]
    contradiction: boolean
    verdict: NewsInterpretationVerdict
  }>
  outlook: Readonly<{
    direction: AnalysisConclusionDirection
    /**
     * 经济影响一句（用户 2026-12-13：第七问，固定三小项——涉及多少钱、影响谁的账本、持续多久）。
     * 一句话、不写方向、不写读数；模型没写就缺席，不印「未写明」。
     */
    economicImpactText?: string
    /** 第三段正文：**只放传导**（哪个变量、怎么传到价格、多快）；作废条件在 `invalidationText`。 */
    mechanism: string
    watchFor: readonly NewsInterpretationWatchRef[]
    /**
     * 作废条件的**原话**（2026-12-12）：`invalidation` 只是快照里的引用，给校验用，读不出句子；
     * 详情抽屉要单独画「什么情况作废」一块，就得有这一格。模型没写就缺席，不印「未写明」。
     */
    invalidationText?: string
    invalidation: NewsInterpretationInvalidation
  }>
  /**
   * 缺口。**新闻线目前恒为 `[]`**（2026-12-12）：缺口计算尚未实现，写死空数组。
   * 所以「空」在这里的意思是**没算**，不是「确实没有缺口」——读侧不得拿它证明「这条没缺口」；
   * 详情页这一块先不画，等快照能算出「缺哪个域、缺哪条读数」再接上。
   */
  gaps: readonly NewsInterpretationGap[]
  /** 要不要转深评：缺席 = 这次没答成是/否（不编、不默认否）。 */
  deepReview?: NewsInterpretationDeepReview
  /**
   * 申猴第一问给出的权重评分（2026-12-16）：量级不再由本地判定模型打，由申猴先打分。
   * 只在本轮判读带出；旧记录/其它路径缺席。
   */
  magnitude?: NewsInterpretationMagnitude
  /**
   * 确认状态（E1，2026-12-24）：来自突发交接题面；非候选 / 没拿到交接判定时缺席（不写默认值）。
   * 巳蛇写稿按原值标「已确认 / 未确认」，`rumor` = 未确认。
   */
  confirmation?: NewsInterpretationConfirmation
  /**
   * 三小项受众（用户 2026-12-14）：谁最关心 / 谁受损 / 谁受益。
   *
   * 从同一问按 `|` 切出来的三段；缺哪项只缺哪项（`无 / 不知道` 记缺席，不写占位）。
   * `cared` 同时仍是评分库里那个 `audience_tag` 的来源（两处取同一个值，不各算一遍）。
   */
  audience?: NewsAudienceGroups
}>

/** 模型产出的结构化正文之外的部分：身份字段由写入侧补。 */
export type NewsInterpretationBody = Pick<
  NewsInterpretationRecord, 'analysisKind' | 'schemaVersion' | 'what' | 'reading' | 'outlook' | 'gaps' | 'deepReview' | 'audience' | 'magnitude' | 'confirmation'
>

/**
 * 三段正文（落库字段与抽屉渲染位）。
 *
 * 映射只有一个实现：`newsValidation.toSummaryParagraphs`。三段的顺序由字段承载，
 * 不靠界面排；落库前三段都必须非空——空段会被渲染侧静默丢掉，等于少一段。
 */
export type NewsInterpretationParagraphs = Readonly<{
  summary: string
  change: string
  causalChain: string
}>

export const NEWS_INTERPRETATION_STANCES: readonly NewsInterpretationStance[] = ['bullish', 'bearish', 'neutral']
export const NEWS_INTERPRETATION_EFFECTS: readonly NewsInterpretationCheckEffect[] = ['supports', 'contradicts', 'unrelated']
export const NEWS_INTERPRETATION_GAP_ITEMS: readonly NewsInterpretationGapItem[] = ['amount', 'symbol', 'time', 'market-data']
export const NEWS_INTERPRETATION_GAP_STATES: readonly NewsInterpretationGapState[] = ['not-yet', 'source-empty', 'unreadable']
