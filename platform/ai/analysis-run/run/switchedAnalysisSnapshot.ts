import type { EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { AnalysisProseLanguage } from '../contracts/analysisOutput'
import type { AnalysisRun } from '../contracts/analysisRun'
import type { AnalysisCapabilityHooks, AnalysisHookRegistry, AnalysisRunContext } from '../contracts/hooks'

export type SwitchedIdentity = Readonly<{ capabilityId: string; analysisId: string }>

export type SwitchedSnapshotTrigger = Readonly<{
  triggerKey: string
  moduleId?: string | null
  triggerEventKey?: string | null
  analysisKind?: string
  triggeredItemId?: string
}>

export function isSwitchedIdentity(
  hooks: Readonly<{ capabilityId: string; analysisId: string }>,
  identities: readonly SwitchedIdentity[]
): boolean {
  return identities.some(identity => identity.capabilityId === hooks.capabilityId && identity.analysisId === hooks.analysisId)
}

export function resolveAnalysisHookOf(
  registry: AnalysisHookRegistry,
  trigger: Readonly<{
    triggerKey: string
    moduleId?: string | null
    triggerEventKey?: string | null
    analysisKind?: string
  }>
): Readonly<{ hooks: AnalysisCapabilityHooks }> | undefined {
  return registry.resolve({
    triggerKey: trigger.triggerKey,
    moduleId: trigger.moduleId ?? null,
    triggerEventKey: trigger.triggerEventKey ?? null,
    ...(trigger.analysisKind === undefined ? {} : { analysisKind: trigger.analysisKind })
  })
}

/**
 * 冻结/入队处对已切身份走能力 `buildSnapshot`；未切身份返回 `undefined`，由未切换的旧路径继续处理。
 * 平台只做路由与运行上下文骨架，注册表与身份开关由装配注入。
 */
export async function buildSwitchedAnalysisSnapshot(input: Readonly<{
  trigger: SwitchedSnapshotTrigger
  eventGroupId: string
  asOf: string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  registry: AnalysisHookRegistry
  switchedIdentities: readonly SwitchedIdentity[]
}>): Promise<EvidenceSnapshot | undefined> {
  if (input.switchedIdentities.length === 0) return undefined
  const resolved = resolveAnalysisHookOf(input.registry, input.trigger)
  if (resolved === undefined) return undefined
  if (!isSwitchedIdentity(resolved.hooks, input.switchedIdentities)) return undefined
  const analysisKind = (input.trigger.analysisKind ?? 'market') as AnalysisRun['analysisKind']
  const run: AnalysisRun & Readonly<{ triggeredItemId?: string }> = {
    id: `pending-snapshot-${input.eventGroupId}`,
    schemaVersion: 1,
    analysisKind,
    ...(input.trigger.moduleId === undefined ? {} : { moduleId: input.trigger.moduleId }),
    ...(input.trigger.triggerEventKey === undefined ? {} : { triggerEventKey: input.trigger.triggerEventKey }),
    eventGroupId: input.eventGroupId,
    snapshotId: '',
    snapshotHash: '',
    analysisPhase: 'initial',
    triggerKey: input.trigger.triggerKey,
    idempotencyKey: `pending-snapshot-${input.eventGroupId}`,
    status: 'queued',
    attempt: 1,
    retryOfRunId: null,
    modelProviderId: null,
    modelId: null,
    policyVersion: '',
    promptVersion: '',
    skillVersion: '',
    outputSchemaVersion: 1,
    jobRunId: null,
    traceId: null,
    failureCode: null,
    failureDetailCode: null,
    validationMode: null,
    queuedAt: input.asOf,
    startedAt: null,
    completedAt: null,
    ...(input.trigger.triggeredItemId === undefined ? {} : { triggeredItemId: input.trigger.triggeredItemId })
  }
  const context: AnalysisRunContext = {
    run,
    now: input.asOf,
    timeZone: input.timeZone(),
    ...(input.getLanguage === undefined ? {} : { getLanguage: input.getLanguage })
  }
  return resolved.hooks.buildSnapshot(context)
}
