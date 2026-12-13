/**
 * 审稿结论与发布回执的判据（2026-12-13 从 `postGenerationWorkflow.ts` 抽出）。
 *
 * 主文件顶在 500 行门禁上，而这里是纯判据（不碰运行时、不碰记录），单列一份：
 * - `reviewVerdictOf`：三值（发 / 不发 / 不继续）＝结算；「不过 / 打回 / 改」＝改稿要求，不算结算；
 * - `publishedReceiptOf`：群里真的发出去了没有（`PUBLISHED:ok` / `status=sent`，不要求行首）。
 */
const REVIEW_VERDICT_LINE = /^(?:整单结论|结论)\s*[：:]\s*(.*)$/u
const FINAL_VERDICTS: readonly string[] = ['发', '通过', '过', '可以发', '不发', '不继续', '拒', '拒稿']
/** 终态里「判发」的那几个（其余终态值都算「判不发」）。 */
export const PUBLISH_VERDICT_PATTERN = /^(?:发|通过|过|可以发)$/u
const REVISION_PATTERN = /^(不过|打回|改|重写|退回|修改)/u

export function reviewVerdictOf(text: string): Readonly<{ final: boolean; reason: string }> {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => REVIEW_VERDICT_LINE.test(raw))
  if (line === undefined) return { final: false, reason: '审稿还没写「结论：」' }
  const value = (REVIEW_VERDICT_LINE.exec(line)?.[1] ?? '').trim()
  if (FINAL_VERDICTS.includes(value)) return { final: true, reason: value }
  if (REVISION_PATTERN.test(value)) return { final: false, reason: `审稿打回（${value}），等改稿后再审` }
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
