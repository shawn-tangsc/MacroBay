/**
 * 殿 zsh 流水的类别与分段（2026-12-18 界面设计口径）。
 *
 * 类别决定整行颜色；分段只负责把「失败」这类结果词单独标红，拼接后必须与整行 text 逐字相同。
 * 渲染层不认识任何词表：它只按 `category` 上色、只给 `danger: true` 的段上红。
 */
export const HALL_LINE_CATEGORIES = [
  'collect',
  'analysis',
  'content',
  'channel',
  'coordination',
  'other'
] as const

export type HallLineCategory = (typeof HALL_LINE_CATEGORIES)[number]

export type HallLineSegment = Readonly<{
  text: string
  danger?: true
}>

/**
 * 给一行文字标出「危险词」所在的那一段（不增加空格/分隔符）。
 *
 * - `dangerWord` 必须由调用方取同一套状态词文案（中「失败」/英 `Failed`），不在渲染层写字面量；
 * - 匹配大小写不敏感，但段内文本保留原文大小写，保证拼回后与原文逐字相同；
 * - `occurrence`：默认最后一次出现（workLog 流水的状态词在行尾）；采集失败行用 `first`
 *   （防止失败原因里再出现一次同样词时标错位置）。
 */
export function hallLineSegmentsWithDanger(
  text: string,
  dangerWord: string,
  options: Readonly<{ occurrence?: 'first' | 'last' }> = {}
): readonly HallLineSegment[] | undefined {
  if (text === '' || dangerWord === '') return undefined
  const lowerText = text.toLowerCase()
  const lowerWord = dangerWord.toLowerCase()
  const index = options.occurrence === 'first' ? lowerText.indexOf(lowerWord) : lowerText.lastIndexOf(lowerWord)
  if (index < 0) return undefined
  const matched = text.slice(index, index + dangerWord.length)
  const before = text.slice(0, index)
  const after = text.slice(index + matched.length)
  const segments: HallLineSegment[] = []
  if (before !== '') segments.push(Object.freeze({ text: before }))
  segments.push(Object.freeze({ text: matched, danger: true }))
  if (after !== '') segments.push(Object.freeze({ text: after }))
  return Object.freeze(segments)
}
