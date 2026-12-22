import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { readWithNormalizedAsOf, requireCanonicalAsOf } from '@platform/ai/product-tools/readAsOfTool'

import { isValidTimeZone } from '../public-query/sentimentOptionsCardPolicy'

const dashboardFactInput = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: { asOf: { type: 'string', format: 'date-time' } }
} as const

const dashboardFactOutput = {
  type: 'object',
  required: ['state', 'asOf'],
  additionalProperties: true,
  properties: {
    state: { type: 'string', enum: ['available', 'stale', 'unavailable', 'source-disabled'] },
    asOf: { type: 'string' },
    failureCode: { type: 'string' }
  }
} as const

export const fearGreedSnapshotTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读恐惧贪婪指数那一刻的读数与更新时刻。返回字段：`state`（四态原样：available / stale / unavailable / source-disabled）、`asOf`、`failureCode`（读不到时的原因码），其余是分数与更新时刻；stale 表示拿到的是过期读数，不是 0。',
  title: { 'zh-CN': '恐惧贪婪读数', 'en-US': 'Fear and greed snapshot' },
  inputSchema: dashboardFactInput,
  outputSchema: dashboardFactOutput,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-fear-greed-snapshot'
})

const sentimentOptionsCardInput = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    /** IANA 时区；不传取观潮自己的时区设置，传了按传入算并回显 `timeZoneUsed`。 */
    timeZone: { type: 'string' }
  }
} as const

export const sentimentOptionsCardTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读情绪与期权合并卡的两半。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），外加两半各自的状态——某半读不到时保留它自己的状态；期权那一半在存储未接时是「未接入」，不是「没有数据」。',
  title: { 'zh-CN': '情绪与期权合并卡', 'en-US': 'Sentiment and options card' },
  inputSchema: sentimentOptionsCardInput,
  outputSchema: dashboardFactOutput,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-sentiment-options-card'
})

let boundFearGreedReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
let boundOptionsCardReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
let boundTimeZoneReader: (() => string) | undefined

export function setFearGreedSnapshotToolReader(
  reader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
): void {
  boundFearGreedReader = reader
}

export function setSentimentOptionsCardToolReader(
  reader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
): void {
  boundOptionsCardReader = reader
}

export function setSentimentOptionsCardTimeZoneReader(reader: (() => string) | undefined): void {
  boundTimeZoneReader = reader
}

export async function handleGetFearGreedSnapshot(input: unknown): Promise<unknown> {
  return readWithNormalizedAsOf(input, parsed => {
    if (boundFearGreedReader === undefined) {
      return Promise.resolve({
        state: 'unavailable',
        asOf: parsed.asOf,
        failureCode: 'fear-greed-query-unavailable'
      })
    }
    return boundFearGreedReader(parsed)
  })
}

export async function handleGetSentimentOptionsCard(input: unknown): Promise<unknown> {
  const parsed = requireCanonicalAsOf(input)
  const requested = (input as { timeZone?: unknown } | null)?.timeZone
  if (requested !== undefined && (typeof requested !== 'string' || requested.trim() === '')) {
    throw Object.assign(new Error('timezone-invalid'), { code: 'invalid-input' })
  }
  const timeZone = typeof requested === 'string' ? requested.trim() : boundTimeZoneReader?.()
  if (timeZone === undefined || !isValidTimeZone(timeZone)) {
    throw Object.assign(new Error('timezone-invalid'), { code: 'invalid-input' })
  }
  if (boundOptionsCardReader === undefined) {
    return {
      state: 'unavailable',
      asOf: parsed.asOf,
      failureCode: 'sentiment-options-card-query-unavailable'
    }
  }
  return readWithNormalizedAsOf({ ...parsed, timeZone }, async withZone => {
    const result = await boundOptionsCardReader!(withZone)
    return result !== null && typeof result === 'object' && !Array.isArray(result)
      ? { ...(result as Record<string, unknown>), timeZoneUsed: timeZone }
      : { timeZoneUsed: timeZone }
  })
}
