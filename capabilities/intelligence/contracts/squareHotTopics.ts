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
  /**
   * **没配代理**（架构师 2026-12-06 定，与下面那条分开）：直连必然失败（已实测），
   * 补救动作是去配代理——与「配了但连不上」是两件事，合并会让读者去点一个没用的按钮。
   */
  'proxy-required',
  /** 拿到的是 WAF 挑战页（占位页 / 「Let's confirm you are human」）。换时间或换出口才可能好。 */
  'waf-blocked',
  /** 25 秒内榜单没渲染出来（页面在、但 VM 里没读到行）。 */
  'render-timeout',
  /** DOM 出来了、但一行都解析不出来：选择器/页面结构变了。 */
  'parse-empty',
  /** 配了代理，但加载失败（网络/隧道类）——与「被 WAF 挡」是两件事，别混。 */
  'proxy-unavailable',
  /**
   * **只限**窗口创建失败或渲染进程崩了（`render-process-gone`）。
   *
   * 收窄是必须的（架构师 2026-12-06）：宽定义的 `window-failed` 就是第二个 catch-all，
   * 会把前五个码全吞掉——那正是这套系统反复犯的「一个泛码代替具体码」。
   */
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
  /**
   * 页面的热度读数（旧文案 `3,866 Discussing` / `958 人讨论中`；2026-12-24 现行中文页 `990,412 次浏览`）。
   * 字段名沿用 `discussingCount`；缺这一项就不出现（不是 0）。
   */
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

/**
 * 热点分类的「有没有市场信息」（产品 2026-12-24 定稿）：`true` 有、`false` 无（知识科普、新手指南、
 * 使用教程、活动、抽奖、推广、平台栏目或运营专题）、`undefined` 未判（缺席或分类 JSON 坏了）。
 * 下游只认这个闭集字段：false 过滤；未判暂缓（不推/不入候选/不解读/不算 worthy/不判 lead）。
 */
export function marketInfoOfClassification(classificationJson: string | undefined): boolean | undefined {
  if (typeof classificationJson !== 'string' || classificationJson.length === 0) return undefined
  try {
    const parsed = JSON.parse(classificationJson) as { marketInfo?: unknown }
    if (parsed.marketInfo === true) return true
    if (parsed.marketInfo === false) return false
    return undefined
  } catch {
    return undefined
  }
}

/**
 * 热点势能信号（§9.11，2026-12-24）：由当前榜状态里的上轮读数算出，供 worthy 读口与当前榜读口带出。
 * 缺的原始值（rankPrev / discussingPrev / discussingCount）就不出现对应字段，不补 0、不猜变化。
 */
export type HotTopicMomentum = Readonly<{
  seenCount: number
  firstSeenAt: string
  lastSeenAt: string
  /** 上一轮排名；没有上轮读数就不出现。 */
  rankPrev?: number
  /** `rankPrev - rank`：正数=名次上升（数字变小）。 */
  rankDelta?: number
  /** 上一轮浏览数；没有就不出现。 */
  discussingPrev?: number
  /** `discussingCount - discussingPrev`：正数=浏览增加；任一侧缺席就不出现。 */
  discussingDelta?: number
  /** 首次抓到（`seenCount === 1`）。 */
  newlyListed: boolean
  /** 现行巡榜上升判据 `isRisingTopic` 的结论（唯一实现）。 */
  rising: boolean
}>
