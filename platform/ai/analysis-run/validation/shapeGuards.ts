/** 模型输出形状判据的通用骨架（上限由调用方/能力传入）。 */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

export function hasExactKeys(value: unknown, keys: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false
  const present = Object.keys(value)
  if (present.length < keys.length || present.length > keys.length + optional.length) return false
  if (!keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))) return false
  return present.every((key) => keys.includes(key) || optional.includes(key))
}

export function isBoundedCollectionOf(value: unknown, maxItems: number): value is unknown[] {
  return Array.isArray(value) && value.length <= maxItems
}

export function isBoundedTextOf(value: unknown, maxChars: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxChars
}

export function isBoundedTextCollectionOf(value: unknown, maxItems: number, maxChars: number): value is string[] {
  return isBoundedCollectionOf(value, maxItems) && value.every((item) => isBoundedTextOf(item, maxChars))
}

export function isNonEmptyStringCollectionOf(value: unknown, maxItems: number, maxChars: number): value is string[] {
  return isBoundedTextCollectionOf(value, maxItems, maxChars) && value.length > 0
}
