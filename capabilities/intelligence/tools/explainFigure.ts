import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import {
  isProvenanceExplainQuery,
  parseProvenanceExplanation,
  type ProvenanceExplanation
} from '@platform/ai/analysis-run/contracts/provenanceContracts'
import { explainFigure } from '@platform/ai/analysis-run/provenance/traceabilityExplain'
import { buildProvenanceIndex, renderProvenanceIndex } from '@platform/ai/analysis-run/provenance/traceabilityIndex'

/**
 * 数字来源与算式（设计 144）：只读能力工具 explain_figure 的工具声明与 handler。
 *
 * 口径完全属于平台 provenance 机制（`@platform/ai/analysis-run/provenance/*`）：
 * - 不带 family → 返回可查族的索引（模型得先知道有什么可查，才不会替没有记录的东西编来源）；
 * - 带 family → 返回该族的口径与回答时现读的数值；
 * - 不在本进程的族与未知族都如实说不可用，不猜。
 *
 * owner 注册表（策略值与函数引用）由装配方经平台 `configureTraceabilityOwners` 注入；
 * 本文件不写任何产品 id 或产品路径。
 */
export const provenanceExplainInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { family: { type: 'string' } }
} as const

/** 两种状态：给了族名 → 该族的口径与现值；没给 → 索引（有哪些族可查）。 */
export const provenanceExplainOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    family: { type: 'string' },
    nameKey: { type: 'string' },
    formula: { type: 'object' },
    values: { type: 'object' },
    index: { type: 'string' },
    families: { type: 'array', items: { type: 'string' } },
    notOnThisSide: { type: 'array', items: { type: 'string' } }
  }
} as const

export const explainFigureTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '回答「这个数从哪来、怎么算的」：给出该族的来源路线、观测时刻规则、算式，以及**这次回答现读**的阈值与现值，让模型能原原本本复述前因后果。不带 family 调用返回可查族的索引。限制：算式与数字在回答时向 owner 现读，不是这份说明里的快照，所以复述时必须引用返回里的数值；有一族（日频行的 bp 取整）在渲染侧，不在本进程，问到它要明说不在这一侧、不要替它编来源。只读，不触发分析，不要时间边界。',
  title: { 'zh-CN': '数字来源与算式', 'en-US': 'Figure provenance' },
  inputSchema: provenanceExplainInputSchema,
  outputSchema: provenanceExplainOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  /** 迁移期保留现网 handlerId 后缀：平台拼出 `<productId>.explain-figure`。 */
  handlerKey: 'explain-figure'
})

export type ExplainFigureResult =
  | ProvenanceExplanation
  | Readonly<{ state: 'available'; index: string; families: readonly string[]; notOnThisSide: readonly string[] }>

function unavailable(family: string): ProvenanceExplanation {
  return { state: 'unavailable', family, reason: 'unknown-family', ownedHere: [] }
}

export async function handleExplainFigure(input: unknown): Promise<ExplainFigureResult> {
  const asked = input === undefined || input === null || (typeof input === 'object' && Object.keys(input as object).length === 0)
  if (asked) {
    const index = buildProvenanceIndex()
    return {
      state: 'available' as const,
      index: renderProvenanceIndex(index),
      families: index.families.map(family => family.id),
      notOnThisSide: index.notOnThisSide
    }
  }
  if (!isProvenanceExplainQuery(input)) return unavailable('')
  return parseProvenanceExplanation(explainFigure(input.family)) ?? unavailable(input.family)
}
