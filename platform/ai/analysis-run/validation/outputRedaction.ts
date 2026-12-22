import type { AnalysisOutputRedaction } from '../contracts/analysisOutput'
import { isAnalysisFiniteNumber } from '../contracts/analysisOutput'
import { isPlainRecord } from './shapeGuards'

export { isPlainRecord }
export type { AnalysisOutputRedaction }

/** 违禁模式与替换串是产品/能力策略；平台只提供遍历与留痕机制。 */
export type UnsafeOutputPolicy = Readonly<{
  redactionToken: string
  prohibitedPatterns: readonly RegExp[]
}>

export function redactUnsafeOutput(
  value: unknown,
  policy: UnsafeOutputPolicy
): { value: unknown; redactions: readonly AnalysisOutputRedaction[] } {
  const redactions: AnalysisOutputRedaction[] = []
  const walk = (item: unknown, path: string): unknown => {
    if (typeof item === 'string') {
      let next = item
      for (const pattern of policy.prohibitedPatterns) {
        if (!pattern.test(next)) continue
        next = next.replace(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`), policy.redactionToken)
        redactions.push({ path, pattern: pattern.source })
      }
      return next
    }
    if (typeof item === 'number') return item === 0 ? 0 : item
    if (Array.isArray(item)) return item.map((entry, index) => walk(entry, `${path}[${index}]`))
    if (isPlainRecord(item)) {
      const result: Record<string, unknown> = {}
      for (const [key, entry] of Object.entries(item)) {
        const safeKey = typeof key === 'string' ? walk(key, `${path}.${key}#key`) as string : key
        result[safeKey] = walk(entry, `${path}.${key}`)
      }
      return result
    }
    return item
  }
  return { value: walk(value, ''), redactions }
}

export function containsUnsafeOutput(value: unknown, policy: UnsafeOutputPolicy): boolean {
  if (typeof value === 'string') return policy.prohibitedPatterns.some((pattern) => pattern.test(value))
  if (Array.isArray(value)) return value.some((item) => containsUnsafeOutput(item, policy))
  if (isPlainRecord(value)) {
    return Object.entries(value).some(([key, item]) => containsUnsafeOutput(key, policy) || containsUnsafeOutput(item, policy))
  }
  return typeof value === 'number' && !isAnalysisFiniteNumber(value)
}

export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

/** 一次输出的抹除记录；marker 名由产品/能力给。 */
export function formatUnsafeOutputRedaction(
  runId: string,
  redactions: readonly AnalysisOutputRedaction[],
  marker = 'ANALYSIS_OUTPUT_REDACTION'
): string {
  const fields = [...new Set(redactions.map(redaction => redaction.path))]
  return JSON.stringify({ marker, runId, count: redactions.length, fields })
}

export type UnsafeOutputGuardPolicy = UnsafeOutputPolicy & Readonly<{
  redactionMarker: string
}>

/** 把策略与日志 marker 绑成一组读口；产品/能力只提供策略，遍历与留痕复用平台实现。 */
export function createUnsafeOutputGuards(policy: UnsafeOutputGuardPolicy) {
  return {
    redactUnsafeOutput: (value: unknown) => redactUnsafeOutput(value, policy),
    containsUnsafeOutput: (value: unknown) => containsUnsafeOutput(value, policy),
    formatUnsafeOutputRedaction: (runId: string, redactions: readonly AnalysisOutputRedaction[]) =>
      formatUnsafeOutputRedaction(runId, redactions, policy.redactionMarker)
  }
}
