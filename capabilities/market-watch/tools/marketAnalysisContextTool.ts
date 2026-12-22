import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { queryAnalysisContext } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'

const marketAnalysisContextInputSchema = {
  type: 'object',
  required: ['eventGroupId', 'asOf'],
  additionalProperties: false,
  properties: {
    eventGroupId: { type: 'string' },
    asOf: { type: 'string', format: 'date-time' },
    domains: {
      type: 'array',
      items: { type: 'string', enum: ['macro', 'capital', 'sentiment', 'funding', 'cross-asset'] }
    },
    maxFacts: { type: 'integer', minimum: 1 }
  }
} as const

const marketAnalysisContextOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    schemaVersion: { type: 'integer' },
    profileId: { type: 'string' },
    eventGroupId: { type: 'string' },
    asOf: { type: 'string', format: 'date-time' },
    dataCutoff: { type: 'string', format: 'date-time' },
    snapshotId: { type: ['string', 'null'] },
    snapshotHash: { type: ['string', 'null'] },
    facts: { type: 'array', items: { type: 'object' } },
    missingDomains: { type: 'array', items: { type: 'string' } },
    caveats: { type: 'array', items: { type: 'string' } },
    evidenceRefs: { type: 'array', items: { type: 'object' } },
    sourceHealth: { type: 'array', items: { type: 'object' } },
    domainAccess: { type: 'array', items: { type: 'object' } },
    errorCode: { type: 'string' }
  }
} as const

export const marketAnalysisContextTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取某个事件组在给定 asOf 时刻已冻结的市场分析五域事实上下文。只回答当时已存在的事实；缺失的域列在 missingDomains 里，不用默认值补齐，也不触发任何分析。',
  title: { 'zh-CN': '市场分析上下文', 'en-US': 'Market analysis context' },
  inputSchema: marketAnalysisContextInputSchema,
  outputSchema: marketAnalysisContextOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 256 * 1024,
  handlerKey: 'get-market-analysis-context'
})

let boundRead: ((input: unknown) => Promise<unknown>) | undefined

/** 产品装配处注入公开读模型（市场分析上下文由产品公共读模型组装）；能力包不 import 产品。 */
export function setMarketAnalysisContextToolReader(
  reader: ((input: unknown) => Promise<unknown>) | undefined
): void {
  boundRead = reader
}

type ContextResult = Readonly<{
  state: string
  facts?: readonly Readonly<Record<string, unknown>>[]
  evidenceRefs?: readonly Readonly<Record<string, unknown>>[]
}>

/** 给模型看的上下文不带来源 URL；冻结快照仍保留它们供结论审计。 */
export function withoutSourceUrlsForModel<TResult extends ContextResult>(result: TResult): TResult {
  if (result.state !== 'available') return result
  const stripped = {
    ...result,
    facts: result.facts?.map(({ sourceUrl: _sourceUrl, ...fact }) => fact),
    evidenceRefs: result.evidenceRefs?.map(({ sourceUrl: _sourceUrl, ...ref }) => ref)
  }
  return stripped as TResult
}

export async function handleGetMarketAnalysisContext(input: unknown): Promise<unknown> {
  const result = boundRead === undefined ? await queryAnalysisContext(input) : await boundRead(input)
  if (result === null || typeof result !== 'object' || Array.isArray(result)) return { state: 'unavailable' }
  return withoutSourceUrlsForModel(result as ContextResult)
}
