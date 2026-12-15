/**
 * 「偏离预期」那条分析的冻结输入与提示词（契约见 `179-metric-deviation-analysis-design.md`）。
 *
 * 两条定死的规矩都落在这一层，而不是靠提示词自觉：
 * 1. **输入里没有任何未来量**——不传下一期预期、不传排期、不传点阵图。没有输入，编出来就是无源之数，
 *    会落在数字校验上被拦。这比在提示词里写「不许预测」可靠。
 * 2. **能印进正文的数字只有四个**：实际、预期、偏离量、相对偏离。期次、日期、前值、概率、点位一律不给，
 *    所以模型连「10 月」都写不出来——读者看通知时，哪项哪期由事实那一段说，不靠分析重复。
 */
import type { MacroIndicatorDeviationFact } from '../macro-calendar/macroIndicatorDeviationFact'

/** 冻结输入：字段就这几个，多一个都算「给模型看了别的东西」。 */
export type MetricDeviationAnalysisInput = Readonly<{
  metricLabel: string
  period: string
  actual: string
  consensus: string
  amountDisplay: string
  direction: 'above' | 'below'
}>

export const metricDeviationAnalysisInputKeys = [
  'metricLabel', 'period', 'actual', 'consensus', 'amountDisplay', 'direction'
] as const

/**
 * 把一行偏离事实变成冻结输入。
 *
 * `metricLabel` 由调用方给（语言相关的名字表在调用方那侧），这里不查表——查表就会拉进第二份名字来源。
 */
export function buildMetricDeviationAnalysisInput(
  fact: Pick<MacroIndicatorDeviationFact, 'period' | 'actual' | 'consensus' | 'amountDisplay' | 'direction'>,
  options: Readonly<{ metricLabel: string }>
): MetricDeviationAnalysisInput {
  return Object.freeze({
    metricLabel: options.metricLabel,
    period: fact.period,
    actual: fact.actual,
    consensus: fact.consensus,
    amountDisplay: fact.amountDisplay,
    direction: fact.direction
  })
}

export type MetricDeviationPrompt = Readonly<{ system: string; user: string }>

/**
 * 提示词。三段散文 + 可选 caveats，其余什么都不许有。
 *
 * 不写「禁词表」：要求写成句子（不许预测、数字只能来自给定四项），怎么措辞由模型决定；
 * 判据在 `validateMetricDeviationAnalysis` 里查结构与数字，不读句子。
 */
export function buildMetricDeviationAnalysisPrompt(input: MetricDeviationAnalysisInput): MetricDeviationPrompt {
  const system = [
    '你是一名宏观数据解读员。读者刚刚看到一个一级指标的读数偏离了预期，你要用三句话把它说清楚。',
    '',
    '输出必须是一个 JSON 对象，顶层**只有**这四个键：',
    '- `summary`：一到两句，说清偏离了多少。必须写出偏离的**数值**（例如「偏离 0.1 个百分点」）：'
      + '数值可以与展示串相差不超过 0.05（允许四舍五入到一位小数），但只在单位上带过不算说出来。',
    '- `rates`：对利率路径意味着什么。',
    '- `riskAssets`：对风险资产意味着什么。',
    '- `caveats`：可选，最多 3 条，每条一句话。没有就省略这个键。',
    '',
    '硬约束：',
    '1. 正文里**除了给定的事实数字之外，不许出现任何其他数字**——不写日期、不写期次、不写历史值、',
    '   不写别的指标、不写概率、不写点位、不写目标价。写出来就会被拒收。',
    '2. **不许预测下一次发布，也不许给未来路径的数值。** 可以说机制与方向，不可以说「下次会…」。',
    '3. 只说这三样：偏离多少、对利率、对风险资产。不写免责声明，不写「数据来源」，不谈我们的实现。',
    '4. 中文输出，不要 Markdown，不要代码块。'
  ].join('\n')

  const directionWord = input.direction === 'above' ? '高于' : '低于'
  const user = [
    `指标：${input.metricLabel}`,
    `期次：${input.period}`,
    `实际值：${input.actual}`,
    `预期值：${input.consensus}`,
    `偏离：${input.amountDisplay}（${directionWord}预期）`,
    '',
    '请按上面的 JSON 结构输出。'
  ].join('\n')

  return Object.freeze({ system, user })
}
