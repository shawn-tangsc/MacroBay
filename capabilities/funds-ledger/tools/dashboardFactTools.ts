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

export const capitalConditionsTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读资金面卡片那一刻的读数（稳定币、ETF、杠杆等）。返回字段：`state`（四态原样：available / stale / unavailable / source-disabled）、`asOf`、`failureCode`（读不到时的原因码；available 时缺席），其余字段是该刻各档读数。读不到时给原因码，不返回空数组。',
  title: { 'zh-CN': '资金面读数', 'en-US': 'Capital conditions snapshot' },
  inputSchema: dashboardFactInput,
  outputSchema: dashboardFactOutput,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-capital-conditions-snapshot'
})

let boundReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined

export function setCapitalConditionsToolReader(
  reader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
): void {
  boundReader = reader
}

export async function handleGetCapitalConditionsSnapshot(input: unknown): Promise<unknown> {
  return readWithNormalizedAsOf(input, parsed => {
    if (boundReader === undefined) {
      return Promise.resolve({
        state: 'unavailable',
        asOf: parsed.asOf,
        failureCode: 'capital-conditions-query-unavailable'
      })
    }
    return boundReader(parsed)
  })
}
