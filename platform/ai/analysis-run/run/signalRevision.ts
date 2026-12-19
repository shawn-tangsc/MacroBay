/**
 * 「数据被修订 → 允许再跑一次分析」的纯判据：只比读数相对变化，阈值与排除键由能力注入。
 */
export type SignalRevisionPolicy = Readonly<{
  version: string
  minimumRelativeChange: number
  maximumRevisionsPerDay: number
  excludedValueKeys: readonly string[]
}>

export type SignalRevisionChange = Readonly<{ key: string; previous: number; current: number; relativeChange: number }>

export type SignalRevisionDecision =
  | Readonly<{ revision: false }>
  | Readonly<{ revision: true; change: SignalRevisionChange }>

const FLOAT_EPSILON = 1e-9

export function decideSignalRevision(
  input: Readonly<{
    previousValues: Readonly<Record<string, number>> | undefined
    currentValues: Readonly<Record<string, number>>
  }>,
  policy: SignalRevisionPolicy
): SignalRevisionDecision {
  const previousValues = input.previousValues
  if (previousValues === undefined) return { revision: false }
  let largest: SignalRevisionChange | undefined
  for (const [key, current] of Object.entries(input.currentValues)) {
    if (policy.excludedValueKeys.includes(key)) continue
    if (typeof current !== 'number' || !Number.isFinite(current)) continue
    const previous = previousValues[key]
    if (typeof previous !== 'number' || !Number.isFinite(previous)) continue
    const relativeChange = previous === 0 ? (current === 0 ? 0 : Number.POSITIVE_INFINITY) : Math.abs(current - previous) / Math.abs(previous)
    if (relativeChange + FLOAT_EPSILON < policy.minimumRelativeChange) continue
    if (largest === undefined || relativeChange > largest.relativeChange) largest = { key, previous, current, relativeChange }
  }
  return largest === undefined ? { revision: false } : { revision: true, change: largest }
}
