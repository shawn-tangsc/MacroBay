/**
 * 布局契约（从 `MarketAnalysisDashboardLayout.tsx` 抽出来的纯常量与类型）：
 * 单栏断点、抽屉的边与宽度、两档的类型名。抽出来的原因只有一条——主文件到 500 行上限，
 * 而这些数没有依赖，与 JSX 不是一件事；**数只在这里写一份**，主文件与用例都从这里取。
 */

/**
 * 单栏阈值：与 `marketAnalysisWorkspace.css` 里那条容器查询（`@container mi-analysis-dashboard
 * (max-width: 1303px)`）**同值**。容器就是布局根自己（`container: mi-analysis-dashboard`），
 * 所以这里量根元素的 inline-size 就等于量那条查询的量；用例盯着两边一致。
 */
export const MARKET_ANALYSIS_COMPACT_MAX_WIDTH = 1303

/**
 * 左抽屉（AI 分析与舆情）的形态：**一处配置，翻边只改这里**。
 *
 * 用户 2026-11-24 的触发方式还在改（「往左滚 / 按住往左拖」「从右边往左边弹」），落边随时可能翻。
 * 所以「靠哪一边」只在这一个字段里写死，样式按 `data-edge` 挂左/右两套；翻边改这一处，
 * 抽屉宽度与并排阈值同理——不在样式里散落。
 */
export const MARKET_ANALYSIS_DRAWER = {
  edge: 'right' as 'left' | 'right',
  /** 并排档的**最小**宽：实际是 `max(50%, 420px)`（用户真机：固定 340 太窄）。 */
  width: 420,
  /**
   * 并排覆盖档的阈值：**已退休**（用户 2026-12-11 定：宽档把殿放进右栏，单栏档一律整幅）。
   * 保留常量是为了和单栏断点同值、并让用例能断言「没有再出现第二个断点」。
   */
  sideMinWidth: 1303
} as const

export type MarketAnalysisDrawerTier = 'side' | 'full'
