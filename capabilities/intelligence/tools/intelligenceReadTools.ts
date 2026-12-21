import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import { guardedIntelligenceTool } from './intelligenceToolGuard'
import {
  dailyPulseInputSchema,
  dailyPulseOutputSchema,
  latestConclusionInputSchema,
  latestConclusionOutputSchema,
  timelineInputSchema,
  timelineOutputSchema
} from './intelligenceReadSchemas'

/**
 * intelligence 的 3 条读工具（`get_intelligence_timeline` / `get_latest_conclusion` /
 * `get_daily_pulse`）：工具声明与 handler 从产品 `agent-capabilities/capabilityCatalog.ts` 归位。
 * 时间线服务、摘要仓储与聚合读口由产品装配经 `setIntelligenceReadToolsPort` 晚绑定；
 * 未接线时抛具名错误，不造空结果。
 */
const READ_OUTPUT_BYTES = 64 * 1024

export const intelligenceTimelineTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取情报时间线，可按时间范围、来源组、监控范围、方向、层级等过滤。view=timeline 使用事件时间线（limit 生效）；view=workspace 使用工作台时间线（filters 生效）。限制：只返回用户可见的投影，内部行 id、匹配内部结构与原始载荷不返回；没有条目时 state=empty，不补默认事件。',
  title: { 'zh-CN': '情报时间线', 'en-US': 'Intelligence timeline' },
  inputSchema: timelineInputSchema,
  outputSchema: timelineOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-intelligence-timeline'
})

export const latestConclusionTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取 asOf 时刻之前最新一条已发布分析或复盘的结论：方向、摘要、成立条件、推翻条件、反证与多周期方向。只读已发布的摘要与预测，不触发分析、不生成日报、不写库；asOf 之后发布的结论不会提前出现，没有已发布结论时返回 empty 和 no-published-conclusion，不用模板补写。',
  title: { 'zh-CN': '最新已发布结论', 'en-US': 'Latest published conclusion' },
  inputSchema: latestConclusionInputSchema,
  outputSchema: latestConclusionOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-latest-conclusion'
})

export const dailyPulseTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取每日简报的六行读数：恐惧贪婪、BTC/ETH 资金费率、稳定币、BTC/ETH ETF 净流，以及过去 24 小时舆情摘要。每行带 available/stale/unavailable/source-disabled 状态、窗口与观测时间；缺失或未启用是明确状态，不用 0 或上一值补齐。只读取 asOf 时刻已有的数据，不生成日报、不写库、不触发采集。',
  title: { 'zh-CN': '每日脉搏', 'en-US': 'Daily pulse' },
  inputSchema: dailyPulseInputSchema,
  outputSchema: dailyPulseOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: READ_OUTPUT_BYTES,
  handlerKey: 'get-daily-pulse'
})

export type IntelligenceReadToolsPort = Readonly<{
  getIntelligenceTimeline: (input: unknown) => Promise<unknown>
  getLatestConclusion: (input: unknown) => Promise<unknown>
  getDailyPulse: (input: unknown) => Promise<unknown>
}>

let boundPort: IntelligenceReadToolsPort | undefined

/** 产品装配在启动时接到这三条读口；传 `undefined` 只供用例清理。 */
export function setIntelligenceReadToolsPort(port: IntelligenceReadToolsPort | undefined): void {
  boundPort = port
}

function requireBoundPort(): IntelligenceReadToolsPort {
  if (boundPort === undefined) throw new ProductToolGuardError('handler-error', 'intelligence-read-tools-not-wired')
  return boundPort
}

export async function handleGetIntelligenceTimelineTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, intelligenceTimelineTool.inputSchema, undefined, () => port.getIntelligenceTimeline(input))
}

export async function handleGetLatestConclusionTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, latestConclusionTool.inputSchema, undefined, () => port.getLatestConclusion(input))
}

export async function handleGetDailyPulseTool(input: unknown): Promise<unknown> {
  const port = requireBoundPort()
  return guardedIntelligenceTool(input, dailyPulseTool.inputSchema, undefined, () => port.getDailyPulse(input))
}
