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

/**
 * 「谁最关心 / 谁受损 / 谁受益」三小项（用户 2026-12-14 拍板）。
 *
 * 为什么并进同一问、不新开一问：三样是同一个判断的三面（这条跟谁有关），拆成三次调用要多花
 * 一次模型调用，还很容易三处互相矛盾；问一次、按 `|` 切三段，缺哪段只缺哪段。
 *
 * 这一层只做**形状**（切三段、去编号、去引号、空段当缺席），不建人群词表、不做同义词归一
 * ——与「不许用规则卡 AI 输出」同一条线。
 */
export type NewsAudienceGroups = Readonly<{
  /** 谁最关心：6–12 字的名词短语（沿用上面那个 12 字上限）。 */
  cared?: string
  /** 谁受损：点名群体 + 一句损在哪。 */
  harmed?: string
  /** 谁受益：点名群体 + 一句受益在哪。 */
  benefited?: string
}>

/** 明确的「这一项没有」写法：**是缺席，不是内容**，不写空串冒充回答。 */
const AUDIENCE_ABSENT_MARKS = /^(?:无|没有|暂无|不知道|不详|不适用|不涉及|none|n\/a|-{1,2}|—{1,2})$/iu

/** 去掉口头编号与项名（「② 谁受损：」这类），只留内容。 */
function stripAudienceListMarker(part: string): string {
  return part
    .replace(/^\s*[①②③④⑤1-5][.、)）:：]?\s*/u, '')
    .replace(/^\s*(?:谁最关心|谁受损|谁受益|最关心|受损|受益)\s*[:：]\s*/u, '')
    .replace(WRAPPING_QUOTES, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * 三小项答案 → 三段；缺的就缺席。
 *
 * - 只写了一段（旧口径）→ 只当「谁最关心」，另两项缺席；
 * - 某段写成「无 / 不知道」→ 那一段缺席，**不写占位串**；
 * - 识别不出人群名的「谁最关心」按既有规则丢掉（`newsAudienceTextOf` 负责 12 字与标点判定）。
 */
export function parseNewsAudienceGroups(answer: unknown): NewsAudienceGroups {
  if (typeof answer !== 'string') return Object.freeze({})
  const parts = answer
    .replace(/```[a-zA-Z]*/gu, ' ')
    .split(/[|｜]/u)
    .map(stripAudienceListMarker)
  const first = parts[0]?.replace(/[的\s]+$/u, '').trim()
  // 「无 / 不知道」在第一项也是缺席——不把标记词当成人群体上屏。
  const cared = first === undefined || first.length === 0 || AUDIENCE_ABSENT_MARKS.test(first)
    ? undefined
    : newsAudienceTextOf(first)
  const sentenceOf = (part: string | undefined): string | undefined => {
    if (part === undefined) return undefined
    const text = part.trim()
    return text.length === 0 || AUDIENCE_ABSENT_MARKS.test(text) ? undefined : text
  }
  const harmed = sentenceOf(parts[1])
  const benefited = sentenceOf(parts[2])
  return Object.freeze({
    ...(cared === undefined ? {} : { cared }),
    ...(harmed === undefined ? {} : { harmed }),
    ...(benefited === undefined ? {} : { benefited })
  })
}

/** 三小项都缺席才算空（调用方据此不写这一块）。 */
export function newsAudienceGroupsEmpty(groups: NewsAudienceGroups): boolean {
  return groups.cared === undefined && groups.harmed === undefined && groups.benefited === undefined
}
