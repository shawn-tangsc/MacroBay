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

const openInterestHistoryInput = {
  type: 'object',
  required: ['asOf', 'window'],
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    window: { type: 'string' },
    includeDailyCloses: { type: 'boolean' }
  }
} as const

export const fundingRateHistoryTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读永续资金费率历史与最新一点。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），其余是时间序列与最新一点。没有数据时说清是「源未给出」还是「拿不到」，不返回空序列。',
  title: { 'zh-CN': '资金费率历史', 'en-US': 'Funding rate history' },
  inputSchema: dashboardFactInput,
  outputSchema: dashboardFactOutput,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-funding-rate-history'
})

export const openInterestHistoryTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读永续未平仓量历史（窗口必需）。返回字段：`state`（四态原样）、`asOf`、`failureCode`（读不到时的原因码），其余是时间序列与各时点读数。读不到给原因，不返回空序列。',
  title: { 'zh-CN': '未平仓量历史', 'en-US': 'Open interest history' },
  inputSchema: openInterestHistoryInput,
  outputSchema: dashboardFactOutput,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-open-interest-history'
})

let boundFundingReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
let boundOpenInterestReader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined

export function setFundingRateHistoryToolReader(
  reader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
): void {
  boundFundingReader = reader
}

export function setOpenInterestHistoryToolReader(
  reader: ((input: Record<string, unknown>) => Promise<unknown>) | undefined
): void {
  boundOpenInterestReader = reader
}

export async function handleGetFundingRateHistory(input: unknown): Promise<unknown> {
  return readWithNormalizedAsOf(input, parsed => {
    if (boundFundingReader === undefined) {
      return Promise.resolve({
        state: 'unavailable',
        asOf: parsed.asOf,
        failureCode: 'funding-rate-history-query-unavailable'
      })
    }
    return boundFundingReader(parsed)
  })
}

export async function handleGetOpenInterestHistory(input: unknown): Promise<unknown> {
  return readWithNormalizedAsOf(input, parsed => {
    if (boundOpenInterestReader === undefined) {
      return Promise.resolve({
        state: 'unavailable',
        asOf: parsed.asOf,
        failureCode: 'open-interest-history-query-unavailable'
      })
    }
    return boundOpenInterestReader(parsed)
  })
}
