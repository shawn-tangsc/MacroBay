/**
 * 一级指标「偏离预期」的专门分析：输出契约与校验（契约见 `179-metric-deviation-analysis-design.md`）。
 *
 * 与日报、舆情解读**不共用**提示词、契约、校验入口；共用的只有「判数不判句」这条原则，
 * 以及卡片那一个格式化函数（`formatIndicatorCardValue`，全仓唯一 `toFixed(1)`）。
 *
 * 这个模块是**纯函数**：不碰库、不调模型、不读时钟，好被用例逐条钉住。
 */
import { numbersIn } from '@platform/ai/analysis-run'

/** 顶层键**恰好四个**：多一个即 `shape:top-level:extra`，少一个必填即 `shape:top-level:missing`。 */
export const metricDeviationAnalysisShape = Object.freeze({
  topLevelKeys: ['summary', 'rates', 'riskAssets', 'caveats'] as const,
  requiredKeys: ['summary', 'rates', 'riskAssets'] as const,
  maxCaveats: 3,
  /**
   * 偏离那条的容差（用户 2026-12-09）：比的是**数值**，不是字面。
   *
   * 事实那格印 `+0.13pp`，模型写「偏离 0.1 个百分点」是同一个数在一位小数上的说法——读者看到的就是
   * 这个意思。按字面包含判，会把正确的句子当成编造；0.05 覆盖「四舍五入到一位」这一档，
   * 又不会把 0.2 与 0.13 认成同一个数。
   */
  deviationTolerance: 0.05,
  /** 字数上限：频道一屏内。超长按句截断，全文留在应用内记录。 */
  maxLength: Object.freeze({ summary: 160, rates: 200, riskAssets: 200, caveat: 120 })
})

export type MetricDeviationAnalysis = Readonly<{
  summary: string
  rates: string
  riskAssets: string
  caveats?: readonly string[]
}>

/** 通知里只认这两态；`fact-only` 不是失败，是「话说清了、只是没有分析」的另一句话。 */
export type MetricDeviationAnalysisState = 'analysed' | 'fact-only'

/**
 * 降级理由闭集（架构师 2026-11-27）。只进记录与日志，**通知正文里不出现「分析失败」**——
 * 那是施工话，读者只需要事实那一条。
 */
export const metricDeviationFailureReasons = [
  'model-error',
  'shape-invalid',
  'number-untraced',
  'unsafe-content',
  'timeout',
  'not-enabled'
] as const

export type MetricDeviationFailureReason = typeof metricDeviationFailureReasons[number]

/** 校验需要的、来自日历线的偏离事实（只有这四个数参与判等）。 */
export type MetricDeviationFactNumbers = Readonly<{
  actual: string
  consensus: string
  deviation: string
  relativeDeviation?: string
  previous?: string
}>

/**
 * 校验只有两种结局（2026-12-09「Never Gate AI Output Behind A Rule」）：
 *
 * - **形状不过** → 失败（没东西可发）；
 * - **内容对不上**（偏离没写清、某个数找不到出处）→ **照发**，只把对不上的地方记进 `notes`。
 *
 * 从前这两类都算失败，模型写「偏离 0.1 个百分点」对 +0.13 就被判编造、整条丢掉——那是拿规则卡正文。
 */
export type MetricDeviationValidation =
  | Readonly<{ ok: true; value: MetricDeviationAnalysis; notes?: readonly string[] }>
  | Readonly<{ ok: false; reason: Exclude<MetricDeviationFailureReason, 'model-error' | 'timeout' | 'not-enabled'>; detail: string }>

/**
 * 一个数在**卡片会印的那一位上**是否同一个数。
 *
 * 判据不是容差：每段允许值记下它自己印出来的小数位数（`3.3%` 一位、`317K` 零位），
 * 正文里的数按**那一位**取整后必须与它完全相等。这样「读者看到的两个数一致」与「校验认为有出处」
 * 是同一件事——卡片把 `317.4` 印成 `317K`，正文写 `317K` 就算有出处；写 `317.6K` 就是另一个数。
 *
 * 不调 `tracedToSnapshot`（`|差| < 0.05`）：那是另一把尺子，`3.3` 对 `3.25` 它放过、显示精度不放，
 * 而 `317` 对 `317.4` 反过来。同一件事只留一处判据。
 */
type AllowedNumber = Readonly<{ value: number; decimals: number }>

function parseAllowed(raw: string): AllowedNumber | undefined {
  const normalized = raw.replace(/−/gu, '-').trim()
  const parsed = numbersIn(normalized)[0]
  if (parsed === undefined) return undefined
  const numeral = /\d+(?:\.(\d+))?/u.exec(normalized)
  const decimals = numeral?.[1]?.length ?? 0
  return { value: parsed, decimals }
}

function tracedToDisplayed(value: number, allowed: readonly AllowedNumber[]): boolean {
  return allowed.some(candidate =>
    Number(value.toFixed(candidate.decimals)) === Number(candidate.value.toFixed(candidate.decimals)))
}

/** 允许集：事实那四个数。前值不参与——它不是这一格的结果，引用它就是「提到别的数」。 */
function allowedNumbers(fact: MetricDeviationFactNumbers): readonly AllowedNumber[] {
  return [fact.actual, fact.consensus, fact.deviation, fact.relativeDeviation ?? '']
    .map(parseAllowed)
    .filter((entry): entry is AllowedNumber => entry !== undefined)
}

function proseSections(analysis: MetricDeviationAnalysis): readonly string[] {
  return [analysis.summary, analysis.rates, analysis.riskAssets, ...(analysis.caveats ?? [])]
}

/**
 * 校验：结构 → 偏离串 → 数字出处。三条都只看数据，不读句子怎么写。
 *
 * `summary` 必须原样包含事实那格的偏离展示串（如 `+0.1pp`）——这就是「说清偏离多少」的唯一判据。
 */
export function validateMetricDeviationAnalysis(
  raw: unknown,
  fact: MetricDeviationFactNumbers
): MetricDeviationValidation {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'shape-invalid', detail: 'shape:not-an-object' }
  }
  const record = raw as Record<string, unknown>
  const extra = Object.keys(record).filter((key) => !(metricDeviationAnalysisShape.topLevelKeys as readonly string[]).includes(key))
  if (extra.length > 0) return { ok: false, reason: 'shape-invalid', detail: `shape:top-level:extra:${extra.join(',')}` }
  const missing = metricDeviationAnalysisShape.requiredKeys.filter((key) => typeof record[key] !== 'string' || (record[key] as string).trim() === '')
  if (missing.length > 0) return { ok: false, reason: 'shape-invalid', detail: `shape:top-level:missing:${missing.join(',')}` }

  const summary = (record.summary as string).trim()
  const rates = (record.rates as string).trim()
  const riskAssets = (record.riskAssets as string).trim()
  if (summary.length > metricDeviationAnalysisShape.maxLength.summary
    || rates.length > metricDeviationAnalysisShape.maxLength.rates
    || riskAssets.length > metricDeviationAnalysisShape.maxLength.riskAssets) {
    return { ok: false, reason: 'shape-invalid', detail: 'shape:too-long' }
  }

  let caveats: string[] | undefined
  if (record.caveats !== undefined) {
    if (!Array.isArray(record.caveats) || record.caveats.length > metricDeviationAnalysisShape.maxCaveats) {
      return { ok: false, reason: 'shape-invalid', detail: 'shape:caveats' }
    }
    if (record.caveats.some((entry) => typeof entry !== 'string' || (entry as string).trim() === ''
      || (entry as string).trim().length > metricDeviationAnalysisShape.maxLength.caveat)) {
      return { ok: false, reason: 'shape-invalid', detail: 'shape:caveats' }
    }
    caveats = (record.caveats as string[]).map((entry) => entry.trim())
  }

  const analysis: MetricDeviationAnalysis = { summary, rates, riskAssets, ...(caveats === undefined ? {} : { caveats }) }
  /**
   * 「说清偏离多少」的判据是**数值**，不是字面（用户 2026-12-09）。
   *
   * 从前要求原样包含展示串（`+0.13pp`），模型写「偏离 0.1 个百分点」就被判编造——那是把口径当成
   * 了措辞。现在只问一件事：正文里有没有一个数与事实的偏离值相差不超过 `deviationTolerance`。
   * 负号两种写法（`−` 与 `-`）本来就靠解析抹平，不再需要文本归一。
   */
  const notes: string[] = []
  const deviationValue = parseAllowed(fact.deviation)?.value
  if (deviationValue === undefined
    || !numbersIn(summary).some((value) => Math.abs(value - deviationValue) <= metricDeviationAnalysisShape.deviationTolerance)) {
    // 不拦：只记下「summary 没把偏离写出来」，正文照发。
    notes.push('deviation-not-stated')
  }

  const allowed = allowedNumbers(fact)
  for (const section of proseSections(analysis)) {
    for (const token of numbersIn(section)) {
      /**
       * 偏离是唯一一条允许「按正文小数位取整」的数：事实印 `+0.13pp`，正文写「0.1 个百分点」，
       * 出处仍然是事实那一个数。其余数字照旧只认「印出来一致」，否则 3.36 与 3.3 会被认成同一个数。
       */
      if (tracedToDisplayed(token, allowed)
        || (deviationValue !== undefined && Math.abs(token - deviationValue) <= metricDeviationAnalysisShape.deviationTolerance)) continue
      // 找不到出处也不拦：记下来，正文照发（读者看到的是模型原文）。
      notes.push(`number-untraced:${token}`)
    }
  }
  return { ok: true, value: analysis, ...(notes.length === 0 ? {} : { notes }) }
}