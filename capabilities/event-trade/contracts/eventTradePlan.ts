/**
 * 事件交易 · 预案（`eventTradePlan`）落库与读口契约（用户 2026-12-25：预案要一直调整）。
 *
 * 同一事件可多次出预案：每次新结果覆盖为最新版（`version` 递增），对外的读口只给最新一份。
 * 预案是「模型判断的草稿」，不是判断记录：不落 revision / 纸面 / 命中率，也没有通知。
 */
export type EventTradePlanTone = 'high' | 'mid' | 'low'

export type EventTradePlanBranch = Readonly<{
  id: string
  match: string
  label: string
  condition: string
  tone: EventTradePlanTone
  primary: boolean
  base: boolean
  probability: number
  calls: readonly Readonly<Record<string, unknown>>[]
}>

export type EventTradePlan = Readonly<{
  schemaVersion: 1
  kind: 'plan'
  branches: readonly EventTradePlanBranch[]
}>

export type EventTradePlanRecord = Readonly<{
  eventKey: string
  eventName: string
  /** 同一 eventKey 第几版预案（每次新结果 +1）。 */
  version: number
  plan: EventTradePlan
  generatedAt: string
  runId: string
  snapshot: Readonly<{ id: string; sha256: string }>
}>

export type EventTradePlanView =
  | Readonly<{ state: 'available'; asOf: string; record: EventTradePlanRecord }>
  | Readonly<{ state: 'empty'; asOf: string; eventKey: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>

const TONES: readonly EventTradePlanTone[] = ['high', 'mid', 'low']

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000
}

/**
 * 只查结构形状（与 macro-research 的 `eventTradePlanDefect` 同向，但本能力不依赖它）：
 * 不合形状的模型结果不入库、不伪造；内容好坏不在这里判。
 */
export function eventTradePlanProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return 'plan-not-object'
  if (value.schemaVersion !== 1 || value.kind !== 'plan') return 'plan-header'
  if (!Array.isArray(value.branches) || value.branches.length < 2 || value.branches.length > 4) return 'plan-branch-count'
  const seen = new Set<string>()
  let highlighted = 0
  for (const branch of value.branches) {
    if (!isRecord(branch)) return 'plan-branch-not-object'
    for (const key of ['id', 'match', 'label', 'condition', 'tone', 'primary', 'base', 'probability', 'calls']) {
      if (!(key in branch)) return `plan-branch-missing-${key}`
    }
    if (!isNonEmptyText(branch.id) || !isNonEmptyText(branch.match) || branch.id !== branch.match) return 'plan-branch-id'
    if (seen.has(branch.match)) return 'plan-branch-duplicate'
    seen.add(branch.match)
    if (!isNonEmptyText(branch.label)) return 'plan-branch-label'
    if (!isNonEmptyText(branch.condition)) return 'plan-branch-condition'
    if (typeof branch.tone !== 'string' || !(TONES as readonly string[]).includes(branch.tone)) return 'plan-branch-tone'
    if (typeof branch.primary !== 'boolean' || typeof branch.base !== 'boolean') return 'plan-branch-flags'
    if (branch.primary || branch.base) highlighted += 1
    if (typeof branch.probability !== 'number' || !Number.isInteger(branch.probability) || branch.probability < 0 || branch.probability > 100) {
      return 'plan-branch-probability'
    }
    if (!Array.isArray(branch.calls) || !branch.calls.every(call => isRecord(call))) return 'plan-branch-calls'
  }
  if (highlighted !== 1) return 'plan-branch-highlight'
  return undefined
}

function canonicalUtc(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

export function eventTradePlanRecordProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return 'record-not-object'
  if (!isNonEmptyText(value.eventKey)) return 'eventKey'
  if (typeof value.eventName !== 'string') return 'eventName'
  if (typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 1) return 'version'
  if (!isNonEmptyText(value.runId)) return 'runId'
  if (!canonicalUtc(value.generatedAt)) return 'generatedAt'
  if (!isRecord(value.snapshot) || !isNonEmptyText(value.snapshot.id) || !isNonEmptyText(value.snapshot.sha256)) return 'snapshot'
  const planProblem = eventTradePlanProblem(value.plan)
  return planProblem === undefined ? undefined : `plan:${planProblem}`
}
