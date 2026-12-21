import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import { guardedIntelligenceTool } from './intelligenceToolGuard'
import {
  marketIntelligenceEvidenceInputSchema,
  marketIntelligenceQueryOutputSchema,
  marketIntelligenceTimeBoundInputSchema
} from '@platform/ai/product-tools/capabilitySchemas'

/**
 * intelligence 的 4 条查询读工具（`query_related_events` / `query_impact_timeline` /
 * `get_evidence_excerpt` / `get_source_health`）：从产品 `agent-capabilities/capabilityCatalog.ts`
 * 归位到能力包（§4.1.20.4）。读口由产品装配经 `setIntelligenceQueryToolsPort` 晚绑定；未接线时
 * 抛具名错误，不拿空数据冒充「没有」。
 */
const READ_TIMEOUT_MS = 10_000
const READ_OUTPUT_BYTES = 64 * 1024

export const queryRelatedEventsTool: CapabilityToolDeclaration = Object.freeze({
  description:
    'Query related market intelligence events at asOf. Each event carries its source and evidence references; nothing outside the asOf cut-off is returned.',
  title: { 'zh-CN': '相关事件查询', 'en-US': 'Related events' },
  inputSchema: marketIntelligenceTimeBoundInputSchema,
  outputSchema: marketIntelligenceQueryOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: READ_TIMEOUT_MS,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'query-related-events'
})

export const queryImpactTimelineTool: CapabilityToolDeclaration = Object.freeze({
  description:
    'Query impact timeline visible at asOf. Directions and confidence are the stored assessments, not a new inference by this tool.',
  title: { 'zh-CN': '影响时间线查询', 'en-US': 'Impact timeline' },
  inputSchema: marketIntelligenceTimeBoundInputSchema,
  outputSchema: marketIntelligenceQueryOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: READ_TIMEOUT_MS,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'query-impact-timeline'
})

export const evidenceExcerptTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取某条情报在 asOf 时刻可对外展示的证据摘录（渲染安全：不含凭据、请求头与内部字段）。'
    + '返回字段：查询信封（`asOf`、`servedAt`、`caveats`、`evidenceRefs`、`sourceCoverage` 等）＋ `data` 里的 `evidenceRef`、`title`、`excerpt`、`sourceUrl`、`language`、`translated`；'
    + '`excerpt` 按 `maxExcerptChars` 与 `asOf` **截断**，不够就换一个更窄的引用再问，不许假设被截掉的尾巴。'
    + '取不到时的状态词：`excerpt` 缺席、`caveats` 带 `evidence-not-visible-as-of`——这说的是「那一刻这条证据看不到」，'
    + '**不是**「这条证据不存在」，也不许拿别处的记忆补写。'
    + '无引用怎么办：输入必须有 `asOf`，并至少给一个引用（`evidenceRefId` / `itemId` / `impactId` / `clusterId`）；'
    + '一个引用都不给时查不到具体证据（照旧回上面那条 caveat），**不按时间随便挑一条最近的说**。',
  title: { 'zh-CN': '证据摘录', 'en-US': 'Evidence excerpt' },
  inputSchema: marketIntelligenceEvidenceInputSchema,
  outputSchema: marketIntelligenceQueryOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: READ_TIMEOUT_MS,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-evidence-excerpt'
})

export const sourceHealthTool: CapabilityToolDeclaration = Object.freeze({
  description:
    'Get intelligence source health summary visible at asOf. Health is per source and historical: a source that is unhealthy now may have been healthy at asOf, and the answer says which one it is.',
  title: { 'zh-CN': '情报源健康', 'en-US': 'Source health' },
  inputSchema: marketIntelligenceTimeBoundInputSchema,
  outputSchema: marketIntelligenceQueryOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: READ_TIMEOUT_MS,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-source-health'
})

export type IntelligenceQueryToolsPort = Readonly<{
  queryRelatedEvents: (input: unknown) => Promise<unknown>
  queryImpactTimeline: (input: unknown) => Promise<unknown>
  getEvidenceExcerpt: (input: unknown) => Promise<unknown>
  getSourceHealth: (input: unknown) => Promise<unknown>
}>

let boundPort: IntelligenceQueryToolsPort | undefined

/** 产品装配在启动时把公共查询服务接到这四条读口；传 `undefined` 只供用例清理。 */
export function setIntelligenceQueryToolsPort(port: IntelligenceQueryToolsPort | undefined): void {
  boundPort = port
}

function requireBoundPort(): IntelligenceQueryToolsPort {
  if (boundPort === undefined) throw new ProductToolGuardError('handler-error', 'intelligence-query-tools-not-wired')
  return boundPort
}

export async function handleQueryRelatedEventsTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, queryRelatedEventsTool.inputSchema, undefined, () => port.queryRelatedEvents(input))
}

export async function handleQueryImpactTimelineTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, queryImpactTimelineTool.inputSchema, undefined, () => port.queryImpactTimeline(input))
}

export async function handleGetEvidenceExcerptTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, evidenceExcerptTool.inputSchema, undefined, () => port.getEvidenceExcerpt(input))
}

export async function handleGetSourceHealthTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, sourceHealthTool.inputSchema, undefined, () => port.getSourceHealth(input))
}
