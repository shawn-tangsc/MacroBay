/**
 * 按新闻条目读「最近一次成功判读」的投影（R53 §9.4 WP3，解读线）。
 *
 * 只服务本屏（申猴 · 情报黑市新闻详情两卡）消费的字段：
 * - 证据卡：`why`（量级 / 系统节点 / 敏感度 / s1–s5 与各项依据 / score）；
 * - 判断卡：`audienceText`、`economicImpactText`、`extracted`、`checks`、`invalidationText`、
 *   `deepReview`，以及与判读同一份素材的 `whatText` / `transmission`。
 *
 * 不带殿详情那四个技术/重复块（`scoringComposition` / `io` / `meta` / `verdict` / `object`），
 * 也不在这里读界面句子或重算事实。缺哪块就不带那个键，绝不补「暂无」。
 */

/** 量级与评分依据：取自评分库 `scoring_json` 读口，取不到整块缺席。 */
export type NewsAnalysisWhyView = Readonly<{
  magnitude?: number
  systemic?: boolean
  sensitivity?: 'high' | 'medium' | 'low'
  s1?: number
  s2?: number
  s3?: number
  s4?: number
  s5?: number
  score?: number
  s1Reason?: string
  s2Reason?: string
  s3Reason?: string
  s4Reason?: string
  s5Reason?: string
}>

/** 这条新闻拆出了什么：事件类已翻成人话；三样全缺则整块缺席。 */
export type NewsAnalysisExtractedView = Readonly<{
  eventKind?: string
  entities?: readonly string[]
  quotes?: readonly string[]
}>

/** 一条读数：事实名、值、时点都来自这次运行自己的快照。 */
export type NewsAnalysisCheckView = Readonly<{
  effect: 'supports' | 'contradicts' | 'unrelated'
  label: string
  value: string
  observedAt?: string
}>

export type NewsAnalysisDeepReviewView = Readonly<{
  transfer: boolean
  reason?: string
}>

export type NewsAnalysisDetailView = Readonly<{
  why?: NewsAnalysisWhyView
  audienceText?: string
  economicImpactText?: string
  extracted?: NewsAnalysisExtractedView
  checks?: readonly NewsAnalysisCheckView[]
  invalidationText?: string
  deepReview?: NewsAnalysisDeepReviewView
  whatText?: string
  transmission?: string
}>

/**
 * 读口四态（Chief 2026-12-23 裁定，拆开「没有判读」与「读到了但没内容」）：
 * - `available`：有可展示的投影（`detail` 至少有一个字段）；
 * - `none`：确实没有可读判读——无成功 run 或无摘要（没读过 / 摘要已被保留策略删掉）；
 * - `empty`：有成功 run 且读成功，但投影里没有任何可画块（`why` / `audienceText` /
 *   `economicImpactText` / `extracted` / `checks` / `invalidationText` / `deepReview` /
 *   `whatText` / `transmission` 全空）。界面只为它画「已发布但无可画块」的玻璃卡，
 *   不把「没读过」的 `none` 混进来；
 * - `failed`：读不到（存储或依赖异常，带 `reason`），由界面落块级错误态，不吞成「暂无」。
 */
export type NewsAnalysisReadView =
  | Readonly<{ state: 'available'; detail: NewsAnalysisDetailView }>
  | Readonly<{ state: 'none' }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'failed'; reason?: string }>
