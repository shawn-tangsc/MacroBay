/**
 * 一次模型输出被拒时，运行行记的那条规则名。
 *
 * 从 `analysisOutputValidator` 抽出来只为一件事：那个文件顶到体积上限，而这张表是一段
 * 纯声明——规则名、每条规则管什么、为什么与相邻规则不合并。校验流程与它分开读得懂。
 * 原路径继续重导出，导入方不改。
 *
 * All three rules used to report the same `analysis-missing-evidence`, so a rejection could not be
 * told apart from a genuinely missing source: the reader was told to check intelligence sources when
 * the model had, say, attached a second evidence id to a fact claim. The rule is recorded as the
 * run's failure detail and printed as a diagnostic marker, and the prompt states each rule the model
 * can actually break.
 */
/** A value that matched a prohibited pattern, named so the failure is diagnosable. */
/**
 * Which rule rejected an output.
 *
 * All three used to report the same `analysis-missing-evidence`, so a rejection could not be told
 * apart from a genuinely missing source: the reader was told to check intelligence sources when
 * the model had, say, attached a second evidence id to a fact claim. The rule is recorded as the
 * run's failure detail and printed as a diagnostic marker, and the prompt now states each rule
 * the model can actually break.
 */
export const analysisValidationRules = Object.freeze({
  unknownReference: 'unknown-reference',
  factEvidenceMismatch: 'fact-evidence-mismatch',
  ineligibleMarketReaction: 'ineligible-market-reaction',
  /** The three operation horizons are not all present, or one of them repeats. */
  directionHorizonsIncomplete: 'direction-horizons-incomplete',
  /** An operation direction cites evidence this snapshot does not hold. */
  directionEvidenceMismatch: 'direction-evidence-mismatch',
  /**
   * 宏观发布档：输出没有引用那场发布，或三条读数没进输出（R44）。
   *
   * 语义（论证区引用那场发布的证据引用）与覆盖（实际/预期/前值三条事实的 factId 出现在
   * knownFacts 或 marketReaction.factIds）共用一个码；detail 点名缺哪条或哪场发布。
   */
  macroReleaseMissingField: 'analysis-macro-release-missing-field',
  /**
   * 舆情档：输出没有引用触发那条新闻的事实（R44）。
   *
   * 只引行情读数不算——那条新闻才是这次运行的理由。锚点由编排器从账本读出后传进来。
   */
  newsSentimentTriggerFact: 'analysis-sentiment-without-news-fact',
  /**
   * 市场状态档：输出没有引用触发那条腿的读数（R44）。
   *
   * 腿从规则名取（`sharp-move-<腿>` / `range-break-<腿>`），判据只读引用了哪些腿的读数。
   * 两条没有腿的规则（`reading-flip` / `reading-no-match`）不适用，记具名原因，不静默放过。
   */
  marketStateWithoutTriggerLeg: 'analysis-market-state-without-trigger-leg',
  /**
   * 操作方向越档：只有 `bullish` / `bearish` / `range` 是可执行的方向（R44）。
   *
   * `undecided` / `mixed` 是总判断的合法取值，放进三周期建议里等于把读者要的操作方向留白。
   * 与 `direction-horizons-incomplete` 分开：那条管「缺/重复」，这条管「给了但不是一个方向」。
   */
  directionNotAllowed: 'analysis-direction-not-allowed',
  /**
   * 读者可见正文里出现了 HTML 标签（用户 2026-12-05：正文里冒出 `<details><summary>` 字样）。
   *
   * 折叠是界面的事：渲染层用 `CollapsibleGroup` 按标题生成，调用方（模型也一样）不许写
   * `<details>`。这条只认标签形状，不读句子——它挡的是「模型在替界面排版」这一件事。
   */
  markupInBody: 'analysis-markup-in-body',
  /** 读者可见正文里出现了原始机器时刻（`12-04T00:00Z`）：时刻该由界面统一格式化。 */
  rawInstantInBody: 'analysis-raw-instant-in-body',
  /** 读者可见正文里出现了内部原因码：码该被翻成人话（「这次没拿到」），不该出现在正文。 */
  internalCodeInBody: 'analysis-internal-code-in-body',
  /**
   * The snapshot carries key sentiment, but the conclusion cites none of it.
   *
   * The list is appended on purpose: a conclusion that ignores it cannot be said to have weighed
   * it. Requiring one citation keeps the requirement checkable instead of prompt-only.
   */
  sentimentNotWeighed: 'sentiment-not-weighed',
  /**
   * A policy probability in the conclusion must be traceable: the same value in the frozen snapshot,
   * cited with that fact's own as-of at minute precision. A percentage near "概率/定价" that no
   * policy fact carries is a fabricated number, not a rounding difference.
   */
  policyProbabilityCitation: 'policy-probability-citation',
  /**
   * 任意散文段落里的一个百分数在冻结快照里找不到出处（情景、传导假设、催化剂、方向理由都算）。
   * 判据是数，不读句子：不因措辞拒，也不因「看起来像估算」放行。
   */
  proseNumberCitation: 'prose-number-citation',
  /**
   * The conclusion never returned to the change that triggered the run: it cites something else and
   * talks about the background. Coarse code stays `analysis-missing-evidence`, which is already in
   * the repairable set, so the model gets its one rewrite; the detail names this rule.
   */
  triggerFocus: 'missing-trigger-focus',
  /**
   * 失效条件引用了一个快照里不存在的 id 或时刻（例如「跌破支撑」这种没有事实出处的价位）。
   * 判据是数据：factId 在快照事实里、at 在快照的时刻里；不读那句话怎么写。
   */
  invalidationReference: 'invalidation-not-in-snapshot',
  /**
   * 分析的背离结论与快照里已有的事实相反（`02` 系统设计 §校验规则）。
   *
   * 与 `direction-evidence-mismatch` **不合并**：那条管"引用了不存在的证据"，修法是把引用补成
   * 存在的那个；这条管"结论与已有证据相反"，修法是改判断。合成一个码，模型会去补一个根本不存在的引用。
   */
  divergenceContradiction: 'divergence-contradiction',
  /**
   * 催化剂指向日历上某一场，但写的 `calendarEventKey` 与快照里日历事实的 `eventKey` 对不上
   * （用户 2026-11-24）。判据是数据：键在快照日历事实的 eventKey 集合里就算对，不读那句话怎么写。
   * **不降级成「没写键也照发」**——写了错的键和不写是两件事，前者是把读者指到一场不存在的事件上。
   */
  calendarEventKey: 'unknown-calendar-event'
})

export type AnalysisValidationRule = typeof analysisValidationRules[keyof typeof analysisValidationRules]

/**
 * 一条规则这次判不了（不适用）的**具名原因**。
 *
 * 不适用不是「通过」：市场状态那两条没有腿的规则、快照里没有这条腿读数的运行，都走这里，
 * 由调用方记一行留痕——静默放过等于把「没判」画成「判过了」。
 */
export type AnalysisRuleNotApplicable = Readonly<{ rule: string; reasonCode: string }>

/**
 * 舆情档的触发锚点（R44）：这次运行是**哪一条新闻**引起的。
 *
 * 三种状态分开：有锚点（判据据此查引用）；没有锚点（账本那条在、但取不出条目 → 不判、写具名原因）；
 * **读不到**不在这里——那是基础设施读失败，由编排器按运行失败的具名原因处理，不许混成「不适用」。
 */
export type AnalysisNewsAnchor =
  | Readonly<{ state: 'anchor'; itemId: string }>
  | Readonly<{ state: 'absent'; reasonCode: string }>
