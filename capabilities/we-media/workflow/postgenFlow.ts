/**
 * §9.60.1 发帖流程版本（三棒 A/B 试跑）：
 *
 * - `PostgenFlow = 'legacy-8' | 'three-step'`；默认常量 `legacy-8`（单一常量，无 UI/设置/表）。
 * - 请求带 `flowVersion?: PostgenFlow`（additive；缺省走默认）。A/B 试跑请求显式传 `three-step`。
 * - 试跑请求带 `trial?: { controlWorkKey }` 与 `trialSourcePack?: PostSourcePack`（初判冻结包）。
 * - 三棒与旧 8 棒的第 0 步同名「初判」，只按 flow/记录 schema 区分语义，不按步名判断。
 */
import type { PostGenerationRequest, PostgenFlow } from '@platform/ai/agent/capabilities/postGeneration'

import { normalizeSourcePack, type PostSourcePack } from '../contracts/postSourcePack'

export type { PostgenFlow }

/** 默认流程：A/B 通过且用户/Chief 点头后另提交切 `three-step`；这里保持旧 8 棒。 */
export const POSTGEN_DEFAULT_FLOW: PostgenFlow = 'legacy-8'

/** §9.60.4 trial-only：对照单旧初判结论 + plan（只读冻结，不补造 score/validity/评分维度）。 */
export type PostgenFrozenInitialPlan = Readonly<{
  form: string
  writer: string | null
  defaulted: boolean | null
}>

export type PostgenFrozenInitialConclusion = Readonly<{
  text: string
  at: string | null
  revision: number | null
  seq: number | null
  verdict: string | null
  reason: string | null
  plan: PostgenFrozenInitialPlan
}>

export type PostgenTrial = Readonly<{
  controlWorkKey: string
  frozenInitialConclusion?: PostgenFrozenInitialConclusion
}>

/** 请求上的 additive 试跑字段（Agent 框架/平台请求字段后续可并入平台类型）。 */
export type PostgenRequestAdditions = Readonly<{
  flowVersion?: PostgenFlow
  trial?: PostgenTrial
  trialSourcePack?: PostSourcePack
}>

export type PostGenerationRequestWithFlow = PostGenerationRequest & PostgenRequestAdditions

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 解析 trial-only frozenInitialConclusion：text 与 plan.form 必须非空，其余缺键归 null。 */
export function frozenInitialConclusionOf(raw: unknown): PostgenFrozenInitialConclusion | undefined {
  const source = recordOf(raw)
  if (source === undefined) return undefined
  const text = textOrNull(source.text)
  const planRaw = recordOf(source.plan)
  const form = textOrNull(planRaw?.form)
  if (text === null || planRaw === undefined || form === null) return undefined
  return Object.freeze({
    text,
    at: textOrNull(source.at),
    revision: numberOrNull(source.revision),
    seq: numberOrNull(source.seq),
    verdict: textOrNull(source.verdict),
    reason: textOrNull(source.reason),
    plan: Object.freeze({
      form,
      writer: textOrNull(planRaw.writer),
      defaulted: typeof planRaw.defaulted === 'boolean' ? planRaw.defaulted : null
    })
  })
}

/** 请求的流程版本：只认两个合法值，缺省/非法回落默认常量。 */
export function flowVersionOfRequest(request: unknown): PostgenFlow {
  const raw = recordOf(request)?.flowVersion
  if (raw === 'three-step' || raw === 'legacy-8') return raw
  return POSTGEN_DEFAULT_FLOW
}

/** 试跑标记：只认带非空 controlWorkKey 的对象；没有/非法返回 undefined。 */
export function trialOfRequest(request: unknown): PostgenTrial | undefined {
  const raw = recordOf(recordOf(request)?.trial)
  const key = typeof raw?.controlWorkKey === 'string' ? raw.controlWorkKey.trim() : ''
  if (key === '') return undefined
  const frozen = frozenInitialConclusionOf(raw?.frozenInitialConclusion)
  return Object.freeze({
    controlWorkKey: key,
    ...(frozen === undefined ? {} : { frozenInitialConclusion: frozen })
  })
}

/** 试跑冻结的原素材包（结构归一；不是合法包返回 undefined）。 */
export function trialSourcePackOfRequest(request: unknown): PostSourcePack | undefined {
  return normalizeSourcePack(recordOf(request)?.trialSourcePack) ?? undefined
}

type RunLike = Readonly<{
  workflow?: Readonly<{ steps?: readonly Readonly<{ deliverable?: string }>[] }>
  steps?: readonly Readonly<{ name?: string }>[]
}>

const LEGACY_ONLY_STEP_NAMES = new Set([
  '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '标题', '审卡与大纲', '审正文', '审标题'
])
const THREE_STEP_NAMES = ['初判', '正文', '终审'] as const

function deliverableStepNameOf(deliverable: unknown): string {
  return typeof deliverable === 'string' ? (deliverable.split('：')[0] ?? '').trim() : ''
}

/**
 * 从运行快照认流程：工作流步骤表有旧 8 专属步名 → legacy-8；
 * 步骤表恰好是「初判/正文/终审」三步（或已交步骤里正文/终审紧邻且在前段）→ three-step；
 * 其余（含旧记录/未开跑快照）一律按 legacy-8 读。
 */
export function flowOfRun(run: RunLike): PostgenFlow {
  const specNames = (run.workflow?.steps ?? [])
    .map((spec) => deliverableStepNameOf(spec.deliverable))
    .filter((name) => name !== '')
  if (specNames.length > 0) {
    if (specNames.some((name) => LEGACY_ONLY_STEP_NAMES.has(name))) return 'legacy-8'
    if (specNames.length === 3 && specNames[0] === '初判' && specNames[1] === '正文' && specNames[2] === '终审') {
      return 'three-step'
    }
    if (specNames.includes('素材单') || specNames.length > 3) return 'legacy-8'
  }
  const steps = run.steps ?? []
  if (steps.some((step) => step.name !== undefined && LEGACY_ONLY_STEP_NAMES.has(step.name))) return 'legacy-8'
  const body = steps.find((step) => step.name === '正文')
  const final = steps.find((step) => step.name === '终审')
  if (body !== undefined && final !== undefined) {
    const bodyIndex = (body as Readonly<{ index?: number }>).index
    const finalIndex = (final as Readonly<{ index?: number }>).index
    if (typeof bodyIndex === 'number' && typeof finalIndex === 'number'
      && finalIndex === bodyIndex + 1 && bodyIndex <= 1) return 'three-step'
  }
  if (steps.length === 3 && steps.every((step, index) =>
    step.name === THREE_STEP_NAMES[index] && (step as Readonly<{ index?: number }>).index === index)) return 'three-step'
  return 'legacy-8'
}

/** 从记录 payload 认流程：schema=5 即三棒；老记录（schema<=4）仍旧 8 棒。 */
export function flowOfPayload(payload: Readonly<Record<string, unknown>> | undefined): PostgenFlow {
  if (payload === undefined) return 'legacy-8'
  return payload.schema === 5 ? 'three-step' : 'legacy-8'
}
