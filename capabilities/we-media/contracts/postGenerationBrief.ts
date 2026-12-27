/**
 * §9.60.2 初读 brief（`fields.brief`，唯一形状）：
 *
 * ```
 * brief: {
 *   thesis: string | null,
 *   evidence: string[] | null,
 *   reader: string | null,
 *   numbers: { allow: string[] | null, forbid: string[] | null } | null
 * } | null
 * ```
 * 这里只做类型/键形状归一（缺键 null），不判内容、不判措辞/字数、不按数字值过滤。
 */
export type PostGenerationBriefNumbers = Readonly<{
  allow: readonly string[] | null
  forbid: readonly string[] | null
}>

export type PostGenerationBrief = Readonly<{
  thesis: string | null
  evidence: readonly string[] | null
  reader: string | null
  numbers: PostGenerationBriefNumbers | null
}>

const BRIEF_KEYS = ['thesis', 'evidence', 'reader', 'numbers'] as const
const NUMBER_KEYS = ['allow', 'forbid'] as const

function recordOf(raw: unknown): Readonly<Record<string, unknown>> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Readonly<Record<string, unknown>>
    : undefined
}

function textOrNull(raw: unknown): string | null {
  return typeof raw === 'string' ? raw : null
}

function stringsOrNull(raw: unknown): readonly string[] | null {
  if (!Array.isArray(raw)) return null
  return Object.freeze(raw.filter((entry): entry is string => typeof entry === 'string'))
}

function numbersOrNull(raw: unknown): PostGenerationBriefNumbers | null {
  const source = recordOf(raw)
  if (source === undefined) return null
  const out: Record<string, readonly string[] | null> = {}
  for (const key of NUMBER_KEYS) out[key] = stringsOrNull(source[key])
  return Object.freeze(out) as unknown as PostGenerationBriefNumbers
}

/** 结构归一：不是对象返回 null；四键恒在、缺的写 null。 */
export function normalizeBrief(raw: unknown): PostGenerationBrief | null {
  const source = recordOf(raw)
  if (source === undefined) return null
  return Object.freeze({
    thesis: textOrNull(source.thesis),
    evidence: stringsOrNull(source.evidence),
    reader: textOrNull(source.reader),
    numbers: numbersOrNull(source.numbers)
  })
}

/** 归一后四键是否齐备（只判结构，不判内容）。 */
export function briefShapeReadyOf(raw: unknown): boolean {
  const brief = normalizeBrief(raw)
  if (brief === null) return false
  return brief.thesis !== null && brief.thesis.trim() !== ''
    && brief.evidence !== null
    && brief.reader !== null && brief.reader.trim() !== ''
    && brief.numbers !== null
    && brief.numbers.allow !== null
    && brief.numbers.forbid !== null
}

/** 交接/记录里的可读文本（四组原样，缺项如实 null）。 */
export function briefHandoffTextOf(brief: PostGenerationBrief | null): string {
  if (brief === null) return 'null'
  const list = (items: readonly string[] | null): string =>
    items === null ? 'null' : items.length === 0 ? '（空数组）' : items.map((item, index) => `  ${String(index + 1)}. ${item}`).join('\n')
  return [
    '初读 brief（给写手的四样）',
    `观点一句：${brief.thesis ?? 'null'}`,
    `依据：\n${list(brief.evidence)}`,
    `读者与怕什么/想干嘛：${brief.reader ?? 'null'}`,
    `数字白名单（allow）：\n${list(brief.numbers === null ? null : brief.numbers.allow)}`,
    `数字禁区（forbid）：\n${list(brief.numbers === null ? null : brief.numbers.forbid)}`
  ].join('\n')
}

export { BRIEF_KEYS }
