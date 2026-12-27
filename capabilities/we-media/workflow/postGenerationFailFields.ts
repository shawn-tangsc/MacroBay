/**
 * §9.42.4 失败四件（`payload.fail`）：固定短码、本单群名、标准 8 棒名、最后原因摘要。
 * 只给 failed 终态写；`payload.detail` 仍是完整人话原因，旧记录不回溯。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { groupNameOfPostId } from '../contracts/postGroupName'
import { POSTGEN_STEP_NAMES, POSTGEN_STEP_NAMES_THREE_STEP, stageOf } from './postGenerationDeadline'
import { flowOfPayload, flowOfRun, type PostgenFlow } from './postgenFlow'

export const POST_FAILURE_CODES = [
  'rejected', 'no-progress', 'timeout', 'missing-delivery',
  'review-rejected', 'review-undecided', 'not-ready', 'no-draft',
  'reported-failed', 'runtime-failed', 'fallback-failed'
] as const
export type PostFailureCode = (typeof POST_FAILURE_CODES)[number]
export type PostFailFields = Readonly<{ code: PostFailureCode; group: string; step: string; last: string }>

const STANDARD_STEPS_BY_FLOW: Readonly<Record<PostgenFlow, ReadonlySet<string>>> = Object.freeze({
  'legacy-8': new Set(POSTGEN_STEP_NAMES),
  'three-step': new Set(POSTGEN_STEP_NAMES_THREE_STEP)
})

function standardStep(value: unknown, flow: PostgenFlow): string | undefined {
  const name = typeof value === 'string' ? value.trim() : ''
  return STANDARD_STEPS_BY_FLOW[flow].has(name) ? name : undefined
}

function lastText(...values: readonly string[]): string {
  for (const value of values) {
    const text = value.replace(/\s+/gu, ' ').trim()
    if (text !== '') return text
  }
  return '原因未记录'
}

function groupOf(run: GroupTaskRun): string {
  return run.roomName.trim() || groupNameOfPostId(run.workKey) || ''
}

function codeOf(input: Readonly<{
  run: GroupTaskRun
  summary: string
  reported?: Readonly<{ status: 'succeeded' | 'failed' | 'refused' }>
}>): PostFailureCode {
  if (input.reported !== undefined) {
    return input.reported.status === 'succeeded' ? 'no-draft' : 'reported-failed'
  }
  const detail = input.run.detail
  if (input.run.stuckAt !== null) {
    if (/连续\s*\d+\s*次被拒/u.test(detail)) return 'rejected'
    if (detail.includes('无新交付')) return 'no-progress'
    if (detail.includes('兜底上限') || detail.includes('静默')) return 'timeout'
    return 'runtime-failed'
  }
  const summary = input.summary
  if (summary.includes('兜底上限')) return 'timeout'
  if (summary.includes('打回')) return 'review-rejected'
  if (summary.includes('没写清')) return 'review-undecided'
  if (summary.includes('终审没等到可发布的成稿')) return 'not-ready'
  if (summary.includes('还没交') || summary.includes('开工卡缺')) return 'missing-delivery'
  return 'runtime-failed'
}

function stepOfRun(run: GroupTaskRun, code: PostFailureCode, flow: PostgenFlow): string {
  const stuck = standardStep(run.stuckAt?.step, flow)
  if (stuck !== undefined) return stuck
  if (code === 'review-rejected' || code === 'review-undecided' || code === 'not-ready'
    || code === 'no-draft' || code === 'reported-failed') return '终审'
  const stage = stageOf(run, { flow }).label
  if (STANDARD_STEPS_BY_FLOW[flow].has(stage)) return stage
  const lastStep = [...run.steps].reverse().map((step) => step.name).find((name) => STANDARD_STEPS_BY_FLOW[flow].has(name))
  return lastStep ?? '终审'
}

export function postFailureFieldsOf(input: Readonly<{
  run: GroupTaskRun
  summary: string
  reported?: Readonly<{ status: 'succeeded' | 'failed' | 'refused' }>
}>): PostFailFields {
  const code = codeOf(input)
  const flow = flowOfRun(input.run)
  return {
    code,
    group: groupOf(input.run),
    step: stepOfRun(input.run, code, flow),
    last: lastText(input.summary, input.run.detail)
  }
}

function stepNamesOfPayload(payload: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  const steps = payload?.steps
  if (!Array.isArray(steps)) return []
  return steps
    .map((step) => (step !== null && typeof step === 'object' ? (step as Record<string, unknown>).name : undefined))
    .filter((name): name is string => typeof name === 'string')
}

/** 兜底 failed 的失败四件：没有真实步骤时以「终审」（上报收口处）为最后一步。 */
export function fallbackFailureFieldsOf(input: Readonly<{
  roomName: string
  detail: string
  payload?: Readonly<Record<string, unknown>>
  code?: PostFailureCode
}>): PostFailFields {
  const flow = flowOfPayload(input.payload)
  const standardNames = flow === 'three-step' ? POSTGEN_STEP_NAMES_THREE_STEP : POSTGEN_STEP_NAMES
  const standardSet = STANDARD_STEPS_BY_FLOW[flow]
  const names = stepNamesOfPayload(input.payload)
    .filter((name) => standardSet.has(name))
  const current = input.payload?.currentStep
  const currentIndex = current !== null && typeof current === 'object'
    ? (current as Record<string, unknown>).index
    : undefined
  const currentStep = typeof currentIndex === 'number' && Number.isInteger(currentIndex)
    && currentIndex >= 0 && currentIndex < standardNames.length
    ? standardNames[currentIndex]
    : undefined
  const missing = standardNames.find((name) => !names.includes(name))
  const step = currentStep ?? (names.length === 0 ? '终审' : (missing ?? names.at(-1) ?? '终审'))
  return {
    code: input.code ?? 'fallback-failed',
    group: input.roomName.trim(),
    step,
    last: lastText(input.detail)
  }
}
