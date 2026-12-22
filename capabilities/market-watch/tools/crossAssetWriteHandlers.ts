import { createHash } from 'node:crypto'

import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'

/**
 * 跨资产接口的写/租约操作 handler（从产品 `agent-capabilities` 迁入）。
 *
 * 依赖由产品装配注入（`crossAssetOps` 与 `openChangeLog`），包内不 import 产品代码；
 * 读取快照、执行动作、回读、审计四步与迁入前逐项等价：跨资产这条只有动作没有配置字段变化，
 * `changed` 恒为空对象，`changesConfiguration` 恒为 false，revision 只随接口配置变。
 */

type CrossAssetAction = 'acquire' | 'renew' | 'release' | 'refresh' | 'test-interface' | 'cancel-test'

type CrossAssetInput = {
  action: CrossAssetAction
  leaseId?: string
}

type CrossAssetCommand = Readonly<Record<string, unknown>>

type CrossAssetConfiguration =
  | Readonly<{ state: 'configured' | 'default'; enabled: boolean }>
  | Readonly<{ state: 'unknown' }>

export type CrossAssetOps = Readonly<{
  acquire: () => Promise<CrossAssetCommand>
  renew: (leaseId: string) => Promise<CrossAssetCommand>
  release: (leaseId: string) => Promise<CrossAssetCommand>
  refresh: (leaseId: string) => Promise<CrossAssetCommand>
  testInterface: () => Promise<CrossAssetCommand>
  cancelInterfaceTest: () => Promise<CrossAssetCommand>
  readConfiguration: () => Promise<CrossAssetConfiguration>
}>

type CrossAssetAuditOutcome = 'applied' | 'unchanged' | 'rejected' | 'failed'

type CrossAssetAuditEntry = Readonly<{
  traceId: string
  agentId: string
  agentSessionId: string
  domain: string
  action: string
  sourceId?: string
  before?: unknown
  after?: unknown
  changeSummary: string
  outcome: CrossAssetAuditOutcome
  configurationChanged: boolean
  revisionBefore: string
  revisionAfter: string
  createdAt: string
}>

type CrossAssetChangeLog = Readonly<{ append: (entry: CrossAssetAuditEntry) => unknown }>

/** 产品 `WriteHandlerDeps` 的结构子集：只声明这条 handler 真正用到的两项。 */
export type CrossAssetWriteHandlerDeps = Readonly<{
  crossAssetOps: CrossAssetOps
  openChangeLog: () => CrossAssetChangeLog
}>

type WriteSnapshot = Readonly<{ revision: string; value: Record<string, unknown> }>

type ChangedFields = Record<string, { before: unknown; after: unknown }>

const CROSS_ASSET_CAPABILITY = { id: 'configure_cross_asset_interface', domain: 'cross-asset' } as const
const AUDIT_WARNING = 'Configuration change could not be recorded in the audit log.'

export async function handleConfigureCrossAssetInterface(
  input: unknown,
  deps: CrossAssetWriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  const value = input as CrossAssetInput
  const leaseId = value.leaseId
  const before = await readCrossAssetSnapshot(deps)
  const business = { ...(await executeCrossAssetAction(deps.crossAssetOps, value)) }
  const after = await readPostState(() => readCrossAssetSnapshot(deps))
  const changed = after ? diffSnapshots(before.value, after.value) : {}
  const outcome = deriveOutcome(business)
  const configurationChanged = false
  const recorded = await record({
    deps,
    context,
    action: value.action,
    ...(typeof leaseId === 'string' && leaseId.length > 0 ? { target: leaseId } : {}),
    before,
    after,
    changed,
    outcome,
    configurationChanged
  })
  return {
    ...business,
    revisionBefore: before.revision,
    revisionAfter: after?.revision ?? before.revision,
    changed,
    ...(recorded && after ? {} : { auditFailed: true })
  }
}

async function executeCrossAssetAction(
  ops: CrossAssetOps,
  value: CrossAssetInput
): Promise<Record<string, unknown>> {
  switch (value.action) {
    case 'acquire':
      return { ...(await ops.acquire()) }
    case 'renew':
      return { ...(await ops.renew(requireLeaseId(value))) }
    case 'release':
      return { ...(await ops.release(requireLeaseId(value))) }
    case 'refresh':
      return { ...(await ops.refresh(requireLeaseId(value))) }
    case 'test-interface':
      return { ...(await ops.testInterface()) }
    case 'cancel-test':
      return { ...(await ops.cancelInterfaceTest()) }
  }
}

function requireLeaseId(value: CrossAssetInput): string {
  if (typeof value.leaseId !== 'string' || value.leaseId.length === 0) {
    throw new ProductToolGuardError('missing-property', 'Missing required parameter: leaseId.')
  }
  return value.leaseId
}

/** 跨资产接口自己的 revision：只由配置状态和 enabled 位决定。 */
function computeCrossAssetRevision(configuration: CrossAssetConfiguration): string {
  const row = configuration.state === 'unknown' ? 'unknown' : `${configuration.state}|${configuration.enabled === true}`
  return createHash('sha256').update(row).digest('hex').slice(0, 12)
}

async function readCrossAssetSnapshot(deps: CrossAssetWriteHandlerDeps): Promise<WriteSnapshot> {
  const configuration = await deps.crossAssetOps.readConfiguration()
  return { revision: computeCrossAssetRevision(configuration), value: {} }
}

async function readPostState(read: () => Promise<WriteSnapshot>): Promise<WriteSnapshot | null> {
  try {
    return await read()
  } catch {
    return null
  }
}

async function record(input: {
  deps: CrossAssetWriteHandlerDeps
  context: ToolCallContext
  action: string
  target?: string
  before: WriteSnapshot
  after: WriteSnapshot | null
  changed: ChangedFields
  outcome: CrossAssetAuditOutcome
  configurationChanged: boolean
}): Promise<boolean> {
  try {
    input.deps.openChangeLog().append({
      traceId: input.context.toolCallId,
      agentId: input.context.agentId,
      agentSessionId: input.context.agentSessionId,
      domain: CROSS_ASSET_CAPABILITY.domain,
      action: input.action,
      before: input.before.value,
      after: input.after?.value ?? null,
      changeSummary: input.after
        ? summarize(input.action, input.target, input.changed, input.outcome)
        : `${scopeOf(input.action, input.target)}: post-state could not be read`,
      outcome: input.outcome,
      configurationChanged: input.configurationChanged,
      revisionBefore: input.before.revision,
      revisionAfter: input.after?.revision ?? input.before.revision,
      createdAt: new Date().toISOString()
    })
    return true
  } catch {
    try {
      await input.context.log({
        level: 'warn',
        message: AUDIT_WARNING,
        details: {
          capabilityId: CROSS_ASSET_CAPABILITY.id,
          action: input.action,
          traceId: input.context.toolCallId
        }
      })
    } catch {
      // A logging failure must not hide the business result either.
    }
    return false
  }
}

function scopeOf(action: string, target: string | undefined): string {
  return target ? `${action} ${target}` : action
}

/** 跨资产动作不写配置：只有明确的拒绝/失败/未变才不是「已应用但无字段变化」。 */
function deriveOutcome(business: Record<string, unknown>): CrossAssetAuditOutcome {
  const state = typeof business.state === 'string' ? business.state : undefined
  const actionOutcome = typeof business.outcome === 'string' ? business.outcome : undefined
  if (state === 'rejected') return 'rejected'
  if (state === 'failed' || state === 'unavailable' || actionOutcome === 'failed') return 'failed'
  if (state === 'unchanged') return 'unchanged'
  return 'unchanged'
}

function summarize(
  action: string,
  target: string | undefined,
  changed: ChangedFields,
  outcome: CrossAssetAuditOutcome
): string {
  const scope = scopeOf(action, target)
  if (outcome === 'rejected') return `${scope}: rejected`
  if (outcome === 'failed') return `${scope}: failed`
  const fields = Object.entries(changed)
  if (fields.length === 0) return `${scope}: no configuration change`
  return `${scope}: ${fields
    .map(([field, diff]) => `${field} ${formatValue(diff.before)} -> ${formatValue(diff.after)}`)
    .join(', ')}`
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return JSON.stringify(value)
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, entry]) => `${key}=${formatValue(entry)}`)
      .join(' ')
  }
  return String(value)
}

function diffSnapshots(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): ChangedFields {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  const changed: ChangedFields = {}
  for (const key of keys) {
    const previous = Object.hasOwn(before, key) ? before[key] : null
    const next = Object.hasOwn(after, key) ? after[key] : null
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      changed[key] = { before: previous, after: next }
    }
  }
  return changed
}
