/**
 * 「生成帖子」的正文切分（2026-12-13 提到 contracts 共用一份）：
 * 手机推送与殿里详情都从**同一处**切稿，不许各写一套。
 *
 * 只按结构标记切，不判内容：
 * ```
 * 有【正文】…【回执】  取中间那段
 * 只有【正文】         取到末尾
 * 没有标记             整条原文当稿子（宁可多，不许丢）
 * ```
 * 帖子 = 第一行标题 + 其余正文；第一行像一句话（以句末标点收尾）就不是标题，整条当正文。
 */
/** 手机端纯文本：去掉 Markdown 标记（标题井号、加粗、分隔线、引用、行内代码）。 */
export function plainPostText(text: string): string {
  return text
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, '')
    .replace(/`+/g, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function postBodyOfStep(text: string): string {
  const cleaned = plainPostText(text)
  const marker = '【正文】'
  const start = cleaned.indexOf(marker)
  if (start < 0) return cleaned.trim()
  const rest = cleaned.slice(start + marker.length)
  const receiptAt = rest.indexOf('【回执】')
  return (receiptAt >= 0 ? rest.slice(0, receiptAt) : rest).trim()
}

/** 帖子 = 第一行标题 + 其余正文（推送要「上面有标题」，正文里不再重复那一行）。 */

export function splitPostOf(post: string): Readonly<{ title: string; body: string }> {
  const lines = post.split('\n')
  const firstIdx = lines.findIndex((line) => line.trim() !== '')
  if (firstIdx < 0) return { title: '', body: '' }
  const first = lines[firstIdx]!.trim()
  // 第一行像一句话（以句末标点收尾）就不是标题：整条当正文，标题交给调用方回落新闻标题。
  if (/[。！？.!?]$/u.test(first)) return { title: '', body: post.trim() }
  return {
    title: first,
    body: lines.slice(firstIdx + 1).join('\n').trim()
  }
}
