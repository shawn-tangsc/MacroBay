import { REVIEW_REVISION_WORDS, naturalReviewVerdictOf, reviewWordOf } from '../contracts/postGenerationItems'

/**
 * 审稿结论与发布回执的判据（2026-12-13 从 `postGenerationWorkflow.ts` 抽出）。
 *
 * 主文件顶在 500 行门禁上，而这里是纯判据（不碰运行时、不碰记录），单列一份：
 * - `reviewVerdictOf`：三值（发 / 不发 / 不继续）＝结算；「不过 / 打回 / 改」＝改稿要求，不算结算；
 * - `publishedReceiptOf`：群里真的发出去了没有（`PUBLISHED:ok` / `status=sent`，不要求行首）。
 */
const REVIEW_VERDICT_LINE = /^(?:整单结论|结论)\s*[：:]\s*(.*)$/u
/** 终态里「判发」的那几个（其余终态值都算「判不发」）。词表只有一处：contracts/postGenerationItems。 */
export const PUBLISH_VERDICT_PATTERN = /^(?:发|通过|过|可以发)$/u

export function reviewVerdictOf(text: string): Readonly<{ final: boolean; reason: string }> {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => REVIEW_VERDICT_LINE.test(raw))
  if (line === undefined) {
    const natural = naturalReviewVerdictOf(text)
    if (natural === 'pass') return { final: true, reason: '过' }
    if (natural === 'reject') return { final: false, reason: '审稿打回，等改稿后再审' }
    return { final: false, reason: '审稿还没写「结论：」' }
  }
  const value = (REVIEW_VERDICT_LINE.exec(line)?.[1] ?? '').trim()
  /**
   * 结论后面带**一个括注**也算同一个结论（2026-12-14 真机：巳蛇写「结论：过（第 2 次审）」，
   * 旧判据只认整词「过」，把已经过审的成稿判成失败）。只剥**句尾那一处**括注：
   * 「过（第 2 次审）但还要改标题」这种后面还有话的不算——那是没写清，不猜。
   */
  // 词表与括注剥离只在 contracts/postGenerationItems 一处（2026-12-14：过／通过／不过／打回都认）。
  const word = reviewWordOf(value)
  if (word !== undefined) {
    return REVIEW_REVISION_WORDS.includes(word)
      ? { final: false, reason: `审稿打回（${value}），等改稿后再审` }
      : { final: true, reason: word }
  }
  return { final: false, reason: `审稿结论还没落定（${value === '' ? '空' : value}）` }
}

// 回执可能夹在人话里（真机原文：「已发出：21:34，status=sent。正文逐字用的就是你这一版」），
// 所以不要求行首；只认这两个可核的记号，别的词不算。
const PUBLISHED_LINE = /(PUBLISHED:ok|status\s*[=:]\s*sent)/u
export function publishedReceiptOf(steps: readonly Readonly<{ at: string; actor: string; data: string }>[]): Readonly<{ at: string; line: string }> | undefined {
  for (const step of steps) {
    const line = step.data.split('\n').map((raw) => raw.trim()).find((raw) => PUBLISHED_LINE.test(raw))
    if (line !== undefined) return { at: step.at, line }
  }
  return undefined
}

/**
 * 「稿齐就是成品」（2026-12-14 真机：10 棒都交了，只差最后一道审标题没回，整单被判失败、稿被丢掉）。
 * 判据只有一条：**正文够长 + 审正文结论是「发」 + 标题已交**；审标题是过程，稿是产物。
 * 三条缺一条都不算（审正文判「不发」的单不许按成品发出去）。
 */
export const MIN_DRAFT_FOR_READY = 200
export function draftReadyOf(input: Readonly<{
  draft: string
  draftReview: string
  title: string
}>): boolean {
  if (input.draft.trim().length < MIN_DRAFT_FOR_READY) return false
  if (input.title.trim().length < 4) return false
  const verdict = reviewVerdictOf(input.draftReview)
  return verdict.final && PUBLISH_VERDICT_PATTERN.test(verdict.reason)
}
