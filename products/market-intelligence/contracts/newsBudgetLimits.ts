/**
 * 新闻批量（扫描 / 一批信号的成员数）的**唯一一处**尺寸上限。
 *
 * 用户 2026-12-13：按轮次挡的额度（`scorePerRun` / `enrichPerRun`）整条退役——
 * 补正文不传 limit 时把候选全做，评分一轮也不再按调用次数挡；这里不留配额数字。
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
  /** 一次扫描最多读几行判定（旧值 500）。 */
  scanLimit: number
  /** 一批信号最多几个成员（旧值 24；证据形状校验与切批共用这一处）。 */
  memberKeys: number
}>

const NEWS_BUDGET_LIMITS: NewsBudgetLimits = Object.freeze({
  scanLimit: 500, memberKeys: 24
})

export function newsBudgetLimits(): NewsBudgetLimits {
  return NEWS_BUDGET_LIMITS
}
