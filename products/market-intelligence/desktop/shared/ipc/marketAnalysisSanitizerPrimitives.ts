/**
 * 渲染端形状校验的底座：`isText` / `isCanonicalTime` / 精确键集 / 有界列表读取。
 *
 * 从 `marketAnalysisTimelineSanitizers` 抽出来（体积门禁：那份文件已经到 500 行上限，而「结论段
 * 分两组键」这一步只加了几行就顶破）。抽出的只是**判据原语**，判断本身一条没改：
 * 「缺一个必填键就整条不可读」「多一个键就是自造字段」「列表超长只截断不拒收」这些行为都在这里，
 * 语义与抽离前的逐字相同。
 */

const MAX_TEXT_LENGTH = 2_000
const CANONICAL_UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

export { MAX_TEXT_LENGTH }

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH
}

export function isCanonicalTime(value: unknown): value is string {
  if (!isText(value) || !CANONICAL_UTC_MILLIS.test(value)) return false
  try { return new Date(value).toISOString() === value } catch { return false }
}

export function isNullableScalar(value: unknown): boolean {
  return value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
}

export function isTextArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText)
}

/**
 * Exact-record guard that tolerates absent optional fields.
 *
 * Required fields must all be present with own enumerable values, no unknown
 * field may appear, and an optional field may be present (then it is validated by
 * the caller) or absent. This is what lets a newer renderer read a response from
 * an older service without turning the whole DTO into "unavailable".
 */
export function isExactRecordWithOptionals(value: unknown, fields: readonly string[], optional: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const names = Object.getOwnPropertyNames(value)
    return names.every(name => fields.includes(name) || optional.includes(name)) &&
      fields.every((field) => {
        const descriptor = Object.getOwnPropertyDescriptor(value, field)
        return descriptor?.enumerable === true && 'value' in descriptor
      })
  } catch {
    return false
  }
}

export function isExactRecord(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const names = Object.getOwnPropertyNames(value)
    return names.length === fields.length && fields.every((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field)
      return descriptor?.enumerable === true && 'value' in descriptor
    })
  } catch {
    return false
  }
}

/**
 * Reads a list the renderer displays, truncating it to `limit` instead of rejecting a long one.
 *
 * Length is a rendering bound, never a validity rule. `isStringList` used to reject anything past
 * fifty items, so a summary that cited sixty-two evidence rows — the newest and richest analysis in
 * the store — turned its whole detail into 「最新结论详情暂不可用」, and the card healed by itself only
 * when a later, smaller run became the newest node. Only a malformed item fails now.
 */
export function readStringList(value: unknown, limit: number): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.slice(0, limit)
  return items.every(isText) ? items as readonly string[] : undefined
}

/**
 * Reads a stored list of references (evidence and fact identifiers).
 *
 * These are counted rather than drawn, so they never reach a screen and are not truncated: the
 * audit "证据数量" has to be the number the run actually cited instead of a page-sized cap.
 */
export function readReferenceList(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) && value.every(isText) ? value as readonly string[] : undefined
}
