/**
 * 每日「申猴情报摘要」的稳定契约（r57 P1，2026-12-25；产品 PRD `597258b` §三）。
 *
 * 每天 20:00（读者设置时区）把过去 24 小时里申猴线产出的三组要点收口成一条通知：
 * 今日要闻（≤2）→ 今日热点（≤2）→ 博主观点（≤2），总上限 6；无内容组不出现；三组都空不发。
 *
 * 这里只放形状与阈值（一处定义），不读盘、不发通知；选择/渲染/存储/job 各自引用它。
 */

export type NewsDailyDigestLocale = 'zh-CN' | 'en-US'

export const newsDailyDigestPolicy = Object.freeze({
  /** 窗口：发送时刻往前 24 小时。 */
  windowMs: 24 * 60 * 60 * 1000,
  /** 每天 20:00（读者设置时区）；不提供自定义时间设置。 */
  scheduleHour: 20,
  scheduleMinute: 0,
  /** 每组最多 2 条、总上限 6 条。 */
  groupMaxItems: 2,
  totalMaxItems: 6,
  /** 博主观点一句话最多 60 字（超出加 …）。 */
  summaryMaxChars: 60,
  /** 卯兔已列新闻只读清单的调用上限（超时归 unavailable，不当成 none）。 */
  briefingReadTimeoutMs: 3_000,
  /** 判读行扫描：每页条数与单次运行最多扫的条目数（防止一天异常多时无限翻页）。 */
  judgedScanPageSize: 200,
  judgedScanMaxItems: 2_000
})

export type DailyDigestBriefingReadInput = Readonly<{
  /** 读者本地日（YYYY-MM-DD）；卯兔按 `edition_date` 精确匹配，不做时区再换算。 */
  date: string
  locale?: NewsDailyDigestLocale
}>

/**
 * 当日卯兔简报已列新闻 id 的只读结果（三态严格分开）：
 * - `available`：读通且当日有至少一期简报；`itemIds` 可为空（无该栏/无已列新闻），按确实没有处理；
 * - `none`：读通且确认当日无任何简报，不去重；
 * - `unavailable`：读口未接/抛错/超时/形状不符——**不得当成 none**，该期不启用「今日要闻」组。
 */
export type DailyDigestBriefingReadResult = Readonly<
  | { state: 'available'; date: string; editionCount: number; itemIds: readonly string[]; readAt: string }
  | { state: 'none'; date: string; readAt: string }
  | { state: 'unavailable'; date: string; reason?: string; readAt: string }
>

/** 每日简报线经 `ports.readPorts.get('briefing')` 暴露的只读形状（申猴只用类型，不改卯兔选条）。 */
export type DailyDigestBriefingReadPort = Readonly<{
  queryDailyBriefingListedNewsIds: (input: DailyDigestBriefingReadInput) => Promise<DailyDigestBriefingReadResult>
}>

export type DailyDigestNewsItem = Readonly<{
  itemId: string
  /** 中文标题优先，无译文用原标题；原样不改写。 */
  title: string
  /** 来源显示名。 */
  sourceName: string
}>

export type DailyDigestHotTopic = Readonly<{
  slug: string
  /** 话题标签原样（自带 `#`，不再加 `#`）。 */
  tag: string
  rank: number
  /** 浏览数；缺席时行里省略那一段。 */
  views?: number
  /** 发帖理由（`postReason`）；缺席时行里不带理由段。 */
  reason?: string
}>

export type DailyDigestBloggerView = Readonly<{
  statusId: string
  /** 不带 `@` 的博主 handle（行模板自己加 `@`）。 */
  handle: string
  /** 一句话：优先 lead 判定的 reason，缺则原帖正文前 60 字（超出加 …）。 */
  summary: string
}>

export type DailyDigestContent = Readonly<{
  news: readonly DailyDigestNewsItem[]
  hotTopics: readonly DailyDigestHotTopic[]
  bloggerViews: readonly DailyDigestBloggerView[]
}>

export const EMPTY_DAILY_DIGEST_CONTENT: DailyDigestContent = Object.freeze({
  news: Object.freeze([]),
  hotTopics: Object.freeze([]),
  bloggerViews: Object.freeze([])
})

export type DailyDigestCounts = Readonly<{ news: number; hotTopics: number; bloggerViews: number }>

export const EMPTY_DAILY_DIGEST_COUNTS: DailyDigestCounts = Object.freeze({ news: 0, hotTopics: 0, bloggerViews: 0 })

/** 幂等记录的状态（闭集，不许自由文本；补充说明放 reasonCode 等字段）。 */
export type NewsDailyDigestRecordState = 'sent' | 'skipped' | 'failed'

/** 内部原因码（闭集，只进日志/存储，不上读者可见面）。 */
export type NewsDailyDigestReasonCode =
  | 'no-content'
  | 'render-failed'
  | 'submit-unavailable'
  | 'submit-rejected'
  | 'submit-failed'
