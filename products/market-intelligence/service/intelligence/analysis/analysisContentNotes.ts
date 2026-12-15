/**
 * 内容判据的**唯一归宿**：问模型一次，仍不合就照发并标注（用户 2026-12-09 定，无例外）。
 *
 * 背景（2026-12-10 Chief 派这一笔）：`macroReleaseTriggerFactsVerdict` 这类判据读的是模型写出来的
 * 内容，然后决定「这一篇发不发」。按新原则那属于缺陷——两种允许的归宿是**删掉**或**改成回问**；
 * 绝不允许拦：不丢段、不判失败、不换兜底句。
 *
 * 所以这里不产生「失败」，只产生两样东西：
 * 1. **问题**：第一次发现内容对不上（规则在 `analysisContentRules` 里），编排器据此去问模型一次；
 * 2. **注记**（`contentNote`）：问过之后仍对不上，照发，但读者要能看到「这一处没核对到」。
 *
 * 形状（空返回、缺骨架段、信封解析不出）不在这里——那是「没有可发布的内容」，仍由校验器判失败。
 */

/**
 * **哪些规则是「内容判断」**——唯一出处在下面这张表，校验器与编排器都读它。
 *
 * 表里的规则只允许两种归宿：**问模型一次**，问过仍不合就**照发并标注**。任何一个都永远不许
 * 变成「这次运行失败」。不在表里的规则才是形状（空返回、缺骨架段、信封解析不出），那种才判失败。
 *
 * 放在一处是有原因的：校验器按它决定「记注记还是拒绝」，编排器按它决定「问还是判死」——
 * 两边各写一份，迟早一份改了另一份没改，读者看到的就是「同样的问题有时能发、有时判失败」。
 */
export const analysisContentRules: ReadonlySet<string> = Object.freeze(new Set([
  'analysis-macro-release-missing-field',
  'analysis-sentiment-without-news-fact',
  'analysis-market-state-without-trigger-leg',
  'sentiment-not-weighed',
  'missing-trigger-focus',
  'divergence-contradiction',
  'prose-number-citation',
  'policy-probability-citation',
  'invalidation-not-in-snapshot',
  'unknown-calendar-event',
  'fact-evidence-mismatch',
  'unknown-reference',
  'ineligible-market-reaction',
  'direction-evidence-mismatch',
  'analysis-markup-in-body',
  'analysis-raw-instant-in-body',
  'analysis-internal-code-in-body'
]))

/** 一条内容注记：记哪条规则、指向哪一处（`detail` 只进审计与日志，不进正文）。 */
export type AnalysisContentNote = Readonly<{ rule: string; detail?: string }>

/**
 * 读者可见的那一句。两种语言各一份，措辞由服务端定（与新闻身份行同一个做法）：
 * 它说的是**我们没核对到**，不是「模型写错了」——后者是替模型判死，前者只是事实。
 */
export function analysisContentNoteText(language: 'zh-CN' | 'en-US'): string {
  return language === 'en-US'
    ? 'One figure or reference above was not matched to this run’s readings; it is published as written.'
    : '上面有一处数字或引用没有核对到本次的读数，已按原文发布。'
}

/**
 * 把注记并进结论的「数据缺口」，并保证同一句只出现一次（同一次运行多条注记也不重复堆叠）。
 *
 * 拼接不算卡（原则里明写允许）：正文一个字不动，只在缺口里加一行事实。
 */
export function appendContentNotesToDataGaps<T extends { dataGaps?: readonly string[] }>(
  conclusion: T,
  notes: readonly AnalysisContentNote[],
  language: 'zh-CN' | 'en-US'
): T {
  if (notes.length === 0) return conclusion
  const note = analysisContentNoteText(language)
  const existing = conclusion.dataGaps ?? []
  if (existing.includes(note)) return conclusion
  return { ...conclusion, dataGaps: [...existing, note] }
}
