import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { readWithNormalizedAsOf } from '@platform/ai/product-tools/readAsOfTool'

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

export const marketDivergenceTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读市场背离那一刻的判定与两条腿的读数。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），其余是判定与两条腿各自的读数。某条腿读不到时保留它自己的状态，不与「背离不存在」混为一谈。',
  title: { 'zh-CN': '市场背离', 'en-US': 'Market divergence' },
  inputSchema: dashboardFactInput,
  outputSchema: dashboardFactOutput,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-market-divergence'
})

let boundReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined

export function setMarketDivergenceToolReader(
  reader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
): void {
  boundReader = reader
}

export async function handleGetMarketDivergence(input: unknown): Promise<unknown> {
  return readWithNormalizedAsOf(input, parsed => {
    if (boundReader === undefined) {
      return Promise.resolve({
        state: 'unavailable',
        asOf: parsed.asOf,
        failureCode: 'market-divergence-query-unavailable'
      })
    }
    return boundReader(parsed)
  })
}
