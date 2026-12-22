/**
 * 殿 zsh 流水的分段（2026-12-18 最终版口径）。
 *
 * 一行由最多三段组成：标题段（角色名 + 动作标题）、结果段、失败词段。
 * 颜色不在数据里写死：整行靠 `roleColor`（角色身份色名，壳层 actorColors 唯一出处）+ `routine`
 * （定时采集整行例行灰）决定；只有失败词段固定用失败红 + 字重 600。
 */
export const HALL_LINE_PART_KINDS = ['title', 'result', 'failure'] as const
export type HallLinePartKind = (typeof HALL_LINE_PART_KINDS)[number]

export type HallLinePart = Readonly<{
  kind: HallLinePartKind
  text: string
}>

/**
 * 把一行文字拆成结果段 + 失败词段（不增删任何字符）。
 *
 * `failureWord` 由调用方取同一套状态词文案（中「失败」/英 `Failed`）；匹配不区分大小写，
 * 段内保留原文大小写。`occurrence`: 采集失败行用 `first`（理由里可能再出现同一个词，
 * 只有状态下那个词要标红）；其他行用 `last`。
 */
export function hallLinePartsWithFailure(
  text: string,
  failureWord: string | undefined,
  occurrence: 'first' | 'last' = 'last'
): readonly HallLinePart[] | undefined {
  if (text === '') return undefined
  if (failureWord === undefined || failureWord === '') return Object.freeze([Object.freeze({ kind: 'result', text })])
  const lowerText = text.toLowerCase()
  const lowerWord = failureWord.toLowerCase()
  const index = occurrence === 'first' ? lowerText.indexOf(lowerWord) : lowerText.lastIndexOf(lowerWord)
  if (index < 0) return Object.freeze([Object.freeze({ kind: 'result', text })])
  const matched = text.slice(index, index + failureWord.length)
  const before = text.slice(0, index)
  const after = text.slice(index + matched.length)
  const parts: HallLinePart[] = []
  if (before !== '') parts.push(Object.freeze({ kind: 'result', text: before }))
  parts.push(Object.freeze({ kind: 'failure', text: matched }))
  if (after !== '') parts.push(Object.freeze({ kind: 'result', text: after }))
  return Object.freeze(parts)
}
