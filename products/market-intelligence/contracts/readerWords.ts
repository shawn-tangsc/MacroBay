/**
 * 落库前的**读者词**统一（用户 2026-12-10：「我哪看得懂什么这一拍那一拍」）。
 *
 * 模型会用「这一拍 / 上一拍」说「这一次 / 上一次」；它不是错，是我们内部的计时单位。
 * 在**写记录之前**换一次，存进去的就是读者读到的；三面（详情 / 时间轴 / 推送）读同一份，
 * 不再各换一次（各换一次就是三份实现，今天已经为「三面各拼一份」付过两次代价）。
 *
 * 边界（Chief 定）：**只处理这四个词**，不扩成词表——扩成词表就是拿句式正则卡 AI 输出；
 * 只换词，不删句、不改发不发、不判内容。
 */
const READER_WORD_REPLACEMENTS: readonly (readonly [RegExp, string])[] = Object.freeze([
  [/这一拍/gu, '这一次'],
  [/那一拍/gu, '那一次'],
  [/本拍/gu, '这次'],
  [/上一拍/gu, '上一次']
] as const)

export type ReaderWordsRewrite = Readonly<{
  text: string
  /** 换了哪些词、各几次：落一行日志，事后能对账。 */
  replaced: readonly Readonly<{ word: string; count: number }>[]
}>

export function readerWordsOf(text: string): ReaderWordsRewrite {
  let next = text
  const replaced: { word: string; count: number }[] = []
  for (const [pattern, replacement] of READER_WORD_REPLACEMENTS) {
    const count = next.match(pattern)?.length ?? 0
    if (count === 0) continue
    next = next.replace(pattern, replacement)
    replaced.push({ word: replacement, count })
  }
  return { text: next, replaced }
}
