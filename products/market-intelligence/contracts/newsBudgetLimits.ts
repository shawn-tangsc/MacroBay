/**
 * 新闻批量（评分 / 正文抓取 / 扫描 / 一批信号的成员数）的**唯一一处**上限。
 *
 * 从 `analysisMeasureMode.ts` 拆出来（2026-12-08）：那个文件里还躺着一个已经没有任何读方的
 * `ANALYSIS_BUDGET_MODE`，两者混住会让人以为「改额度模式就能改新闻批量」——它们不是一件事。
 *
 * **这里没有开关**：观察窗（`budgetObservation`）管的是分析额度，与新闻批量的批大小无关——
 * 测真实调用量不是让新闻评分一轮打穿几百条（那会把模型账单和一次运行的时长一起放大）。
 * 所以这里保留稳态数字；要调就改这几行本身。
 *
 * 放在 `contracts/`：证据形状校验与切批共用 `memberKeys`，两处各写一个数会漂。
 */
export type NewsBudgetLimits = Readonly<{
  /** 一轮评分最多几次模型调用（旧值 20）。 */
  scorePerRun: number
  /** 一轮正文抓取最多几条（旧值 20）。 */
  enrichPerRun: number
  /** 一次扫描最多读几行判定（旧值 500）。 */
  scanLimit: number
  /** 一批信号最多几个成员（旧值 24；证据形状校验与切批共用这一处）。 */
  memberKeys: number
}>

const NEWS_BUDGET_LIMITS: NewsBudgetLimits = Object.freeze({
  scorePerRun: 20, enrichPerRun: 20, scanLimit: 500, memberKeys: 24
})

export function newsBudgetLimits(): NewsBudgetLimits {
  return NEWS_BUDGET_LIMITS
}
