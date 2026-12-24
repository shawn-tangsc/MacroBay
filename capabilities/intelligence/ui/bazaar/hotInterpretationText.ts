/**
 * 热点解读的落库文本首行是代码前置的身份行 `${topicTag} · ${topicUrl}`（squareHotTopicsPatrolRun）。
 * 详情只显示三段解读正文：首行是「话题 · http(s) URL」时剥掉它，其余段落与空行原样保留。
 * 只影响展示，不改写存库的 interpretation。
 */
const HOT_IDENTITY_LINE = /^.+ · https?:\/\/\S+$/u

export function stripHotInterpretationIdentityLine(text: string): string {
  const lines = text.split(/\r?\n/u)
  const first = (lines[0] ?? '').trim()
  if (!HOT_IDENTITY_LINE.test(first)) return text
  let index = 1
  while (index < lines.length && (lines[index] ?? '').trim() === '') index += 1
  return lines.slice(index).join('\n')
}
