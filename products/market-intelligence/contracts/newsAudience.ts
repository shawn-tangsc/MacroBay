/**
 * 「谁会最关心这条内容」——**开放回答**（用户 2026-12-09 改口径）。
 *
 * 之前定过九类闭集，用户当天改掉：不穷举、不建词表、不做同义词归一，模型说什么就用什么
 * （与「不许用规则卡 AI 输出」同一条线）。所以这里**没有**任何标签表，只有三件形状处理：
 *
 * 1. 去首尾空白、去包裹的引号/书名号、把内部换行压成空格；
 * 2. 超过 12 个字**截断**（不判失败）；
 * 3. 空的、只剩标点的 → 不落标签，界面也不显示空位。
 *
 * 取舍（写进提交说明）：自由文本**不能用来做统计/筛选**——将来要「按受众筛选」，只能改回闭集，
 * 那是那时的产品决定；在那之前别再建标签表或别名表。
 *
 * 两处都问（评分一次、申猴分析一次）时**以分析为准**，分析没答成才回落评分那次。
 */
export const newsAudiencePolicy = Object.freeze({
  /**
   * 一句话上限：12 个字（用户口径）。**空格不计**——「做 ETH 合约的短线交易者」正好 12 个字，
   * 若把空格算进去会被截成「做 ETH 合约的短线交」，把读者要的信息切掉了。超了截断，不判失败。
   */
  maximumCharacters: 12
})

const WRAPPING_QUOTES = /^[\s"'“”‘’「」『』《》]+|[\s"'“”‘’「」『』《》]+$/gu

/** 模型说的一句话 → 可上屏的标签；不可用就 `undefined`（不猜、不补）。 */
export function newsAudienceTextOf(answer: unknown): string | undefined {
  if (typeof answer !== 'string') return undefined
  const cleaned = answer
    .replace(/```[a-zA-Z]*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(WRAPPING_QUOTES, '')
    .trim()
  if (cleaned.length === 0) return undefined
  const characters = [...cleaned]
  // 只剩标点也不上屏：那不是「谁最关心」，是一句话没说完。
  if (characters.every(character => /[\s，。、；：！？,.;:!?—-]/u.test(character))) return undefined
  // 按**非空白字符**计数，输出保留原空格：中英混写时空格不该占名额。
  let counted = 0
  const kept: string[] = []
  for (const character of characters) {
    if (character !== ' ') counted += 1
    if (counted > newsAudiencePolicy.maximumCharacters) break
    kept.push(character)
  }
  return kept.join('').trim()
}

/**
 * 两处答案合成一个：**分析优先，评分兜底**；都没有就不显示。
 *
 * 为什么分析优先：分析那次读全文/事实段并要做判断，对「这条跟谁有关」理解更深。
 */
export function resolveNewsAudienceText(analysis: unknown, scoring: unknown): string | undefined {
  return newsAudienceTextOf(analysis) ?? newsAudienceTextOf(scoring)
}
