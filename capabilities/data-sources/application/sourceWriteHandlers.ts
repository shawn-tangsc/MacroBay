import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { computeConfigurationRevision } from '@platform/ai/product-tools/configurationRevision'
import {
  runAuditedWrite,
  type WriteAuditDeps,
  type WriteSnapshot
} from '@platform/ai/product-tools/writeAudit'

import {
  sourceRequiresCredential,
  type IntelligenceCollectionPreset,
  type IntelligenceSourceProfile
} from '../schema/intelligenceSource'
import type {
  SafeIntelligenceSourceDefinition,
  SaveIntelligenceSourceProfileInput
} from '../schema/intelligenceSourcesContracts'

const CONFIGURE_CAPABILITY = { id: 'configure_intelligence_source', domain: 'source-config' } as const
const OPERATE_CAPABILITY = { id: 'operate_intelligence_source', domain: 'operations' } as const

type ConfigureSourceInput = {
  action: 'save-profile' | 'set-enabled'
  sourceId?: string
  collectionPreset?: IntelligenceCollectionPreset
  monitoredSymbols?: string[]
  enabled?: boolean
}

type OperateSourceInput = {
  action: 'run-now' | 'test-connection' | 'retry-assessment'
  sourceId?: string
  itemId?: string
}

/** 源写 handler 的站点服务端口（由装配层把 sourcesService 接成这组方法；能力不认产品模块实例）。 */
export type SourceWriteServicePort = Readonly<{
  listDefinitions: () => readonly SafeIntelligenceSourceDefinition[]
  listProfiles: () => Promise<readonly IntelligenceSourceProfile[]>
  saveProfile: (input: SaveIntelligenceSourceProfileInput) => Promise<unknown>
  setEnabled: (input: Readonly<{ sourceId: string; enabled: boolean }>) => Promise<Readonly<{ state: string; reasonCode?: string }>>
  runNow: (input: Readonly<{ sourceId: string }>) => Promise<Readonly<Record<string, unknown>>>
  testConnection: (input: Readonly<{ sourceId: string }>) => Promise<Readonly<Record<string, unknown>>>
}>

export type SourceWriteHandlerDeps = Readonly<{
  /** 当前产品 id（由装配注入，能力不写死产品名）；用于凭据交接的 settingsDrawer 目标。 */
  productId: string
  sourcesService: SourceWriteServicePort
  /** 单条判读重试（跨能力运营动作，装配层注入 intelligence service 的读口）。 */
  retryItemAssessment: (input: Readonly<{ itemId: string }>) => Promise<Readonly<Record<string, unknown>>>
  audit: WriteAuditDeps
}>

export async function handleConfigureIntelligenceSource(
  input: unknown,
  deps: SourceWriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  const value = input as ConfigureSourceInput
  const sourcesService = deps.sourcesService

  if (value.action === 'save-profile') {
    const sourceId = requireString(value.sourceId, 'sourceId')
    const patch = profilePatch(value)
    return runAuditedWrite({
      deps: deps.audit,
      context,
      capability: CONFIGURE_CAPABILITY,
      action: value.action,
      target: sourceId,
      sourceId,
      read: () => readSourceSnapshot(deps, sourceId),
      execute: async () => {
        await sourcesService.saveProfile({ sourceId, ...patch })
        return { state: 'saved', sourceId }
      }
    })
  }

  if (value.action === 'set-enabled') {
    const sourceId = requireString(value.sourceId, 'sourceId')
    if (typeof value.enabled !== 'boolean') {
      throw new ProductToolGuardError('missing-property', 'Missing required parameter: enabled.')
    }
    const enabled = value.enabled
    return runAuditedWrite({
      deps: deps.audit,
      context,
      capability: CONFIGURE_CAPABILITY,
      action: value.action,
      target: sourceId,
      sourceId,
      read: () => readSourceSnapshot(deps, sourceId),
      execute: async () => {
        const result = await sourcesService.setEnabled({ sourceId, enabled })
        if (result.state === 'rejected') {
          // 需要钥匙却没配：这是**拒绝**，不是保存成功；把原因码原样交给调用方。
          throw new Error(result.reasonCode ?? 'credential-required')
        }
        return { state: 'saved', sourceId, enabled }
      }
    })
  }

  // 两个 action 在上面都处理完了；这里只为类型收窄，走守卫的「动作字段不对」码。
  throw new ProductToolGuardError('invalid-action-fields', `Unknown action: ${String(value.action)}`)
}

export async function handleOperateIntelligenceSource(
  input: unknown,
  deps: SourceWriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  const value = input as OperateSourceInput
  const sourcesService = deps.sourcesService

  if (value.action === 'retry-assessment') {
    const itemId = requireString(value.itemId, 'itemId')
    return runAuditedWrite({
      deps: deps.audit,
      context,
      capability: OPERATE_CAPABILITY,
      action: value.action,
      target: itemId,
      changesConfiguration: false,
      read: () => readRevisionSnapshot(deps),
      execute: async () => {
        const result = await deps.retryItemAssessment({ itemId })
        return { itemId, ...result }
      }
    })
  }

  const sourceId = requireString(value.sourceId, 'sourceId')
  return runAuditedWrite({
    deps: deps.audit,
    context,
    capability: OPERATE_CAPABILITY,
    action: value.action,
    target: sourceId,
    sourceId,
    changesConfiguration: false,
    read: () => readRevisionSnapshot(deps),
    execute: async () => {
      if (value.action === 'run-now') {
        return { ...(await sourcesService.runNow({ sourceId })) }
      }
      return { ...(await sourcesService.testConnection({ sourceId })) }
    }
  })
}

/**
 * The credential handoff (design 152 §5): a settings entry point and field
 * names. Never a value, never a mask, never a history row.
 */
export type RequestSourceCredentialDeps = Readonly<{
  productId: string
  sourcesService: Pick<SourceWriteServicePort, 'listDefinitions'>
}>

export async function handleRequestSourceCredential(
  input: unknown,
  deps: RequestSourceCredentialDeps
): Promise<unknown> {
  const sourceId = requireString((input as { sourceId?: string }).sourceId, 'sourceId')
  const definition = deps.sourcesService
    .listDefinitions()
    .find((candidate) => candidate.sourceId === sourceId)
  if (!definition) {
    throw new ProductToolGuardError('handler-error', 'Source is not available.')
  }
  return {
    handoff: 'credential-entry',
    sourceId,
    // 落点是产品自己的配置抽屉「数据源」屏（架构师 2026-11-11 签的 `settingsDrawer` 形状）：
    // 平台设置里那一页已经撤掉，这里不许再留一个指向不存在面板的 id。
    settingsDrawer: { productId: deps.productId, menuId: 'sources' },
    fields: sourceRequiresCredential(definition.authMode) ? ['apiKey'] : []
  }
}

async function readSourceSnapshot(
  deps: SourceWriteHandlerDeps,
  sourceId: string
): Promise<WriteSnapshot> {
  const profiles = await deps.sourcesService.listProfiles()
  return {
    revision: computeConfigurationRevision({ profiles }),
    value: sourceConfigValue(profiles, sourceId)
  }
}

async function readRevisionSnapshot(deps: SourceWriteHandlerDeps): Promise<WriteSnapshot> {
  const profiles = await deps.sourcesService.listProfiles()
  return { revision: computeConfigurationRevision({ profiles }), value: {} }
}

/** The profile fields an agent may read or change, and nothing else (no credentialRef). */
function sourceConfigValue(
  profiles: readonly IntelligenceSourceProfile[],
  sourceId: string
): Record<string, unknown> {
  const profile = profiles.find((candidate) => candidate.sourceId === sourceId)
  if (!profile) return {}
  return {
    sourceId: profile.sourceId,
    enabled: profile.enabled === true,
    collectionPreset: profile.collectionPreset,
    scopePolicy: profile.scopePolicy,
    rawArchiveEnabled: profile.rawArchiveEnabled === true,
    retentionMode: profile.retentionMode,
    autoReplayAfterParserUpgrade: profile.autoReplayAfterParserUpgrade === true,
    ...(profile.monitoredSymbols && profile.monitoredSymbols.length > 0
      ? { monitoredSymbols: [...profile.monitoredSymbols] }
      : {})
  }
}

function profilePatch(value: ConfigureSourceInput): Partial<SaveIntelligenceSourceProfileInput> {
  const patch: Partial<SaveIntelligenceSourceProfileInput> = {}
  if (value.collectionPreset !== undefined) patch.collectionPreset = value.collectionPreset
  if (value.monitoredSymbols !== undefined) patch.monitoredSymbols = [...value.monitoredSymbols]
  return patch
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ProductToolGuardError('missing-property', `Missing required parameter: ${name}.`)
  }
  return value
}
