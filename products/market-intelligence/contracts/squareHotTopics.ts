/**
 * 币安广场「热门话题」这一条的**契约**：一行是什么、抓不到时是哪一种失败、旧数据能用多久。
 *
 * 取数必须真浏览器（用户 2026-12-06 拍板、Chief 实测）：纯 HTTP 一律撞 AWS WAF（202 挑战页），
 * 所以这里定义的是「真浏览器读出 DOM 之后」的形状，与怎么取数无关——解析与判据可以单独跑用例。
 */

/**
 * 抓不到时的五种原因。**一条一个码，不许用一个泛码代替**：读者要做的事不同
 * （等一会儿 / 检查代理 / 更新解析 / 重试）。
 */
export const SQUARE_HOT_TOPICS_FAILURE_REASONS = [
  /** 拿到的是 WAF 挑战页（占位页 / 「Let's confirm you are human」）。换时间或换出口才可能好。 */
  'waf-blocked',
  /** 25 秒内榜单没渲染出来（页面在、但 VM 里没读到行）。 */
  'render-timeout',
  /** DOM 出来了、但一行都解析不出来：选择器/页面结构变了。 */
  'parse-empty',
  /** 应用代理不可用（连出网都没成）——与「被 WAF 挡」是两件事，别混。 */
  'proxy-unavailable',
  /** 隐藏窗口本身没建起来/崩了/被销毁。 */
  'window-failed'
] as const

export type SquareHotTopicsFailureReason = (typeof SQUARE_HOT_TOPICS_FAILURE_REASONS)[number]

export function isSquareHotTopicsFailureReason(value: unknown): value is SquareHotTopicsFailureReason {
  return typeof value === 'string' && (SQUARE_HOT_TOPICS_FAILURE_REASONS as readonly string[]).includes(value)
}

/** 榜单的一行。字段与页面一一对应，**没有的字段就不出现**（缺席＝这一次页面没给，不是 0）。 */
export type SquareHotTopicRow = Readonly<{
  rank: number
  /** 话题标签，含 `#`（页面原样）。 */
  topicTag: string
  /** 话题链接（绝对地址）。 */
  topicUrl: string
  /** 币种标签（页面上有才写）。 */
  coinSymbol?: string
  /** 涨跌，页面原样字符串（如 `-0.99%`）——不做数值计算，避免把展示串当读数。 */
  coinChange?: string
  /** 讨论数（页面写 `3,866 Discussing`）；缺这一项就不出现。 */
  discussingCount?: number
}>

export type SquareHotTopicsCapture = Readonly<{
  items: readonly SquareHotTopicRow[]
  /** 这一份是什么时候抓到的（UTC、规范 ISO）。读者看到的「上一次成功 · 几点」就是它。 */
  capturedAt: string
  /** 抓的是哪一页：排查时要知道页面改版没有。 */
  sourcePage: string
}>

export const squareHotTopicsPolicy = Object.freeze({
  /** 用户 2026-12-06 定：30 分钟抓一次。 */
  cadenceMs: 30 * 60 * 1_000,
  /**
   * 旧数据沿用的上限：**三个抓取周期**（90 分钟）。
   *
   * 与舆情「数据已过期」同一条口径（三个采集周期），不另发明一个数：超过它就报「这一次抓不到」，
   * 而不是继续把两小时前的榜单当今天用。
   */
  staleAfterMs: 3 * 30 * 60 * 1_000,
  /** 页面最多给 10 条；这里留上限是防解析器把整页文本当榜单。 */
  maximumItems: 20,
  /** 等榜单渲染的上限：25 秒（Chief 2026-12-06 给的口径）。 */
  renderTimeoutMs: 25_000
})
