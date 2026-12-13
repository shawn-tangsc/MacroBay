/**
 * 「生成帖子」按项收的**解析**（2026-12-13，业务侧；不许进群任务运行时）。
 *
 * 只按**行首项名**匹配，不从整段话里猜内容：任务卡里写死「每项一行、行首写项名 + 冒号」，
 * 收口时把成员那一棒原文逐行扫，命中项名就取冒号后的值；后续缩进行并入同一项（多行值不拆散）。
 * 命中不到就是 undefined —— 详情画「未记录」，我们不去原文里猜。
 */
export const PREP_ITEM_NAMES = Object.freeze([
  '素材', '要答的问题', '受众', '传导', '关键读数', '观点', '论证', '逻辑大纲',
  '读者的钱怎么办', '身份', '心情', '版面'
] as const)

export type PrepItemName = typeof PREP_ITEM_NAMES[number]

/** 审稿结论只有三种取值（用户 2026-12-13 定）：别的写法一律当没写，不猜。 */
export const REVIEW_VERDICTS = Object.freeze(['发', '不发', '不继续'] as const)
export type ReviewVerdict = typeof REVIEW_VERDICTS[number]

const LINE_PREFIX = /^\s*([^：:\n]{1,12})\s*[：:]\s?(.*)$/u

const isIndented = (line: string): boolean => /^(\s{2,}|\t)/u.test(line)

/** 按项收「开工前」：项名固定、顺序固定；返回命中的项（没命中的键不出现）。 */
export function parsePrepOf(text: string): Readonly<Record<PrepItemName, string>> {
  const out: Partial<Record<PrepItemName, string>> = {}
  let current: PrepItemName | null = null
  for (const rawLine of text.split('\n')) {
    const match = LINE_PREFIX.exec(rawLine)
    const name = match?.[1]?.trim() ?? ''
    if ((PREP_ITEM_NAMES as readonly string[]).includes(name)) {
      current = name as PrepItemName
      const value = (match?.[2] ?? '').trim()
      if (value !== '') out[current] = value
      continue
    }
    // 缩进行并入上一项（多行值不拆散）；非缩进的散句不是任何一项的内容，丢掉不猜。
    if (current !== null && isIndented(rawLine)) {
      const value = rawLine.trim()
      if (value !== '') out[current] = out[current] === undefined ? value : `${out[current]}\n${value}`
    }
  }
  return out as Readonly<Record<PrepItemName, string>>
}

export type ReviewParsed = Readonly<{
  verdict?: ReviewVerdict
  reason?: string
  rounds?: string
}>

/** 按项收「产物」：结论（发/不发/不继续）、理由、改稿轮次；结论不在三值内就不收。 */
export function parseReviewOf(text: string): ReviewParsed {
  const out: { verdict?: ReviewVerdict; reason?: string; rounds?: string } = {}
  let current: 'reason' | 'rounds' | null = null
  for (const rawLine of text.split('\n')) {
    const match = LINE_PREFIX.exec(rawLine)
    const name = match?.[1]?.trim() ?? ''
    const value = (match?.[2] ?? '').trim()
    if (name === '结论') {
      current = null
      if ((REVIEW_VERDICTS as readonly string[]).includes(value)) out.verdict = value as ReviewVerdict
      continue
    }
    if (name === '理由') {
      current = 'reason'
      if (value !== '') out.reason = value
      continue
    }
    if (name === '改稿轮次') {
      current = 'rounds'
      if (value !== '') out.rounds = value
      continue
    }
    if (current !== null && isIndented(rawLine)) {
      const more = rawLine.trim()
      if (more !== '') out[current] = out[current] === undefined ? more : `${out[current]}\n${more}`
    }
  }
  return out
}
