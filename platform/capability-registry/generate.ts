import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { discoverCapabilityManifests, discoverCommonCapabilityManifests, type DiscoveredCapability } from './scan'
import {
  renderCapabilityRegistryFile, renderCapabilitySettingsLoadersFile, renderCapabilitySurfaceLoadersFile,
  renderCapabilityWindowLoadersFile,
  renderCapabilityAnalysisHooksFile, renderCapabilityAnalysisHooksSwitchesFile,
  renderCapabilityAnalysisRoleProjectionFile, renderCapabilityToolsFile,
  renderCapabilityWorkLogActorsFile, renderCapabilityJobsFile, renderSourceRegistryFile,
  renderCapabilityAssemblyFile, renderCapabilityReadPortsFile, renderCapabilityAgentRolesFile
} from './render'
import type { CapabilityAnalysisRoleProjectionEntry } from '@platform/ai/analysis-run/contracts/analysisRoleProjection'
import type { CapabilityAnalysisHooksSwitch } from './types'
import { CapabilityRegistryValidationError, validateCapabilityManifests } from './validate'
import { auditSourceRegistries, type CalendarFeedView, type CatalogView, type ProviderSourceView } from './sourceAudit'

/** 生成物相对仓库根的路径（脚本与守卫共用同一常数）。 */
export const CAPABILITY_REGISTRY_PATH = 'capabilities/generated/capabilityRegistry.ts'
/** 渲染层设置装载表（按 `settings[].component` 懒加载各包 `ui/index.ts` 的同名导出）。 */
export const CAPABILITY_SETTINGS_LOADERS_PATH = 'capabilities/generated/capabilitySettingsLoaders.ts'
/** 渲染层能力入口装载表（按 `surfaces[].component` 懒加载各包 `ui/index.ts` 的薄入口）。 */
export const CAPABILITY_SURFACE_LOADERS_PATH = 'capabilities/generated/capabilitySurfaceLoaders.ts'
/** 渲染层能力窗口入口装载表（按 `windowEntries[]` 懒加载各包 `ui/index.ts` 的入口组件）。 */
export const CAPABILITY_WINDOW_LOADERS_PATH = 'capabilities/generated/capabilityWindowLoaders.ts'
/** 能力包工作记录 actor 声明汇总（按主代理人顺序排）。 */
export const CAPABILITY_WORK_LOG_ACTORS_PATH = 'capabilities/generated/capabilityWorkLogActors.ts'
/** 能力分析钩子贡献汇总（各能力 `analysis.hooks` 声明）。 */
export const CAPABILITY_ANALYSIS_HOOKS_PATH = 'capabilities/generated/capabilityAnalysisHooks.ts'
/** 能力 S2 逐身份 hooks 驱动开关汇总（各能力 `analysis.hooksSwitch` 声明）。 */
export const CAPABILITY_ANALYSIS_HOOKS_SWITCHES_PATH = 'capabilities/generated/analysisHooksSwitches.ts'
/** 能力分析角色/触发静态投影（渲染层安全，只含数据）。 */
export const CAPABILITY_ANALYSIS_ROLE_PROJECTION_PATH = 'capabilities/generated/capabilityAnalysisRoleProjection.ts'
/** 源项条目聚合（各能力 manifest.sources 投影出 catalog 与 provider 源项段）。 */
export const CAPABILITY_SOURCE_REGISTRY_PATH = 'capabilities/generated/sourceRegistry.ts'
/** 能力工具元数据与懒加载 handler 的生成物（§4.1.4.1）。 */
export const CAPABILITY_TOOLS_PATH = 'capabilities/generated/capabilityTools.ts'
/** 能力 job 声明汇总（manifest.jobs 扁平表）。 */
export const CAPABILITY_JOBS_PATH = 'capabilities/generated/capabilityJobs.ts'
/** 平台自动装配安装清单（§4.1.17 / §4.1.19）。 */
export const CAPABILITY_ASSEMBLY_PATH = 'capabilities/generated/capabilityAssembly.ts'
/** 能力进程内读口汇总（manifest.readPorts）。 */
export const CAPABILITY_READ_PORTS_PATH = 'capabilities/generated/capabilityReadPorts.ts'
/** 能力角色行注册表（各能力 `agents/roles.ts` 完整角色行）。 */
export const CAPABILITY_AGENT_ROLES_PATH = 'capabilities/generated/capabilityAgentRoles.ts'

export interface BuildCapabilityRegistryResult {
  capabilities: readonly DiscoveredCapability[]
  content: string
  settingsLoadersContent: string
  surfaceLoadersContent: string
  windowLoadersContent: string
  workLogActorsContent: string
  analysisHooksContent: string
  analysisHooksSwitchesContent: string
  analysisRoleProjectionContent: string
  sourceRegistryContent: string
  capabilityToolsContent: string
  capabilityJobsContent: string
  capabilityAssemblyContent: string
  capabilityReadPortsContent: string
  capabilityAgentRolesContent: string
}

export interface GenerateCapabilityRegistryOptions {
  workspaceRoot: string
  outputDir?: string
}

export interface GenerateCapabilityRegistryResult {
  filePath: string
  settingsLoadersFilePath: string
  surfaceLoadersFilePath: string
  windowLoadersFilePath: string
  workLogActorsFilePath: string
  analysisHooksFilePath: string
  analysisHooksSwitchesFilePath: string
  analysisRoleProjectionFilePath: string
  sourceRegistryFilePath: string
  capabilityToolsFilePath: string
  capabilityJobsFilePath: string
  capabilityAssemblyFilePath: string
  capabilityReadPortsFilePath: string
  capabilityAgentRolesFilePath: string
  changed: boolean
  capabilityIds: readonly string[]
}

type ToolModuleRef = Readonly<{ module: string; export: string }>

function isToolModuleRef(value: unknown): value is ToolModuleRef {
  return typeof value === 'object' && value !== null
    && typeof (value as { module?: unknown }).module === 'string'
    && typeof (value as { export?: unknown }).export === 'string'
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toolModuleExists(directory: string, modulePath: string): boolean {
  const path = resolve(directory, modulePath)
  if (existsSync(path)) return true
  return ['.ts', '.tsx', '.js', '.mjs'].some((suffix) => existsSync(`${path}${suffix}`))
}

type AnalysisHookContributionShape = {
  capabilityId?: unknown
  analysisKind?: unknown
  analysisId?: unknown
  slots?: {
    agentRole?: ((input: unknown) => unknown) | undefined
    triggerKeys?: unknown
  }
}

/**
 * 构建期读取各能力 analysis/hooks 贡献，抽出可序列化的 agentRole/triggerKeys 静态数据。
 * 不写入任何函数或能力实现；渲染层只读生成物，不写死触发规则。
 */
async function collectAnalysisRoleProjection(
  capabilities: readonly DiscoveredCapability[]
): Promise<readonly CapabilityAnalysisRoleProjectionEntry[]> {
  const rows: CapabilityAnalysisRoleProjectionEntry[] = []
  for (const { directory, manifest } of capabilities) {
    const hooks = manifest.analysis?.hooks
    if (hooks === undefined) continue
    const modulePath = resolve(directory, hooks.module)
    const loaded = (await import(pathToFileURL(modulePath).href)) as Record<string, unknown>
    const contributions = loaded[hooks.export]
    if (!Array.isArray(contributions)) {
      throw new CapabilityRegistryValidationError(
        `capability "${manifest.id}" analysis.hooks.export "${hooks.export}" 必须是数组`
      )
    }
    for (const raw of contributions as AnalysisHookContributionShape[]) {
      if (typeof raw.capabilityId !== 'string' || typeof raw.analysisKind !== 'string' || typeof raw.analysisId !== 'string') {
        throw new CapabilityRegistryValidationError(
          `capability "${manifest.id}" analysis hook 贡献缺少 capabilityId/analysisKind/analysisId`
        )
      }
      const triggerKeys = Array.isArray(raw.slots?.triggerKeys)
        ? (raw.slots!.triggerKeys as Array<Record<string, unknown>>).flatMap(item =>
          typeof item?.prefix === 'string' && typeof item?.category === 'string'
            ? [{
              prefix: item.prefix,
              category: item.category,
              ...(item.moduleId === undefined ? {} : { moduleId: item.moduleId as string | null })
            }]
            : [])
        : []
      let agentRole: CapabilityAnalysisRoleProjectionEntry['agentRole']
      if (typeof raw.slots?.agentRole === 'function') {
        try {
          const value = raw.slots.agentRole({}) as Record<string, unknown> | undefined
          if (value !== undefined && typeof value.agentId === 'string') {
            agentRole = {
              agentId: value.agentId,
              ...(typeof value.roleKey === 'string' ? { roleKey: value.roleKey } : {}),
              ...(Array.isArray(value.skillIds) ? { skillIds: value.skillIds as string[] } : {}),
              ...(Array.isArray(value.allowedTools) ? { allowedTools: value.allowedTools as string[] } : {})
            }
          }
        } catch {
          // 需要运行上下文的角色函数不能静态投影；生成物略去，由运行时能力实现负责。
        }
      }
      rows.push({
        capabilityId: raw.capabilityId,
        analysisKind: raw.analysisKind,
        analysisId: raw.analysisId,
        ...(agentRole === undefined ? {} : { agentRole }),
        triggerKeys
      })
    }
  }
  return rows.sort((left, right) =>
    left.capabilityId.localeCompare(right.capabilityId)
    || left.analysisKind.localeCompare(right.analysisKind)
    || left.analysisId.localeCompare(right.analysisId))
}

/** 生成期审计能力工具元数据（含模块引用）与 handler 声明；不完整直接失败。 */
export async function auditCapabilityTools(capabilities: readonly DiscoveredCapability[]): Promise<void> {
  const seenToolNames = new Map<string, string>()
  for (const { capabilityId, directory, manifest } of capabilities) {
    for (const item of [...(manifest.entrypoints ?? []), ...(manifest.internalTools ?? [])]) {
      if (item.tool === undefined) continue
      let metadata: unknown = item.tool
      if (isToolModuleRef(item.tool)) {
        const path = resolve(directory, item.tool.module)
        if (!toolModuleExists(directory, item.tool.module)) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": 元数据模块不存在 ${item.tool.module}`)
        const module = (await import(pathToFileURL(path).href)) as Record<string, unknown>
        metadata = module[item.tool.export]
        if (metadata === undefined) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": 元数据导出不存在 ${item.tool.export}`)
      }
      if (!isPlainRecord(metadata)) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": 工具元数据必须是对象`)
      if (typeof metadata.description !== 'string' || metadata.description.trim() === '') throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": description 必填`)
      if (!isPlainRecord(metadata.inputSchema) || !isPlainRecord(metadata.outputSchema)) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": inputSchema/outputSchema 必填且为对象`)
      if (typeof metadata.schemaVersion !== 'number' || !Number.isFinite(metadata.schemaVersion)) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": schemaVersion 必填`)
      if (typeof metadata.readOnly !== 'boolean') throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": readOnly 必填`)
      if (typeof metadata.requiresTemporalBoundary !== 'boolean') throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": requiresTemporalBoundary 必填`)
      if (!['never', 'on-sensitive', 'always'].includes(String(metadata.requiresApproval))) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": requiresApproval 非法`)
      if (item.handler === undefined) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": 缺少 handler`)
      const handlerModule = typeof item.handler === 'string' ? item.handler : item.handler.module
      if (!toolModuleExists(directory, handlerModule)) throw new CapabilityRegistryValidationError(`capability "${capabilityId}" tool "${item.id}": handler 模块不存在 ${handlerModule}`)
      const previous = seenToolNames.get(item.id)
      if (previous !== undefined && previous !== capabilityId) throw new CapabilityRegistryValidationError(`capability tool id "${item.id}" 同时出现在 "${previous}" 与 "${capabilityId}"`)
      seenToolNames.set(item.id, capabilityId)
    }
  }
}

/** 扫描 + 校验 + 渲染出文本（不写盘；G8 守卫用它算期望值）。 */
export function auditCapabilitySources(capabilities: readonly DiscoveredCapability[]): void {
  const catalog: CatalogView[] = []
  const providers: ProviderSourceView[] = []
  const feeds: CalendarFeedView[] = []
  for (const { manifest } of capabilities) {
    for (const raw of manifest.sources ?? []) {
      const source = raw as unknown as {
        sourceId?: unknown
        providerId?: unknown
        catalog?: Record<string, unknown>
        provider?: Record<string, unknown>
      }
      const sourceId = typeof source.sourceId === 'string' ? source.sourceId : undefined
      if (sourceId === undefined) continue
      if (source.catalog !== undefined) {
        const entry = source.catalog
        catalog.push({
          sourceId,
          ...(typeof entry.readiness === 'string' ? { readiness: entry.readiness } : {}),
          ...(typeof entry.visibility === 'string' ? { visibility: entry.visibility } : {}),
          supportsRunNow: entry.supportsRunNow === true
        })
      }
      if (source.provider !== undefined) {
        const item = source.provider
        const providerId = typeof item.providerId === 'string' ? item.providerId : typeof source.providerId === 'string' ? source.providerId : undefined
        if (providerId === undefined) continue
        const capabilitiesOf = typeof item.capabilities === 'object' && item.capabilities !== null
          ? item.capabilities as { runNow?: unknown }
          : {}
        providers.push({
          sourceId,
          providerId,
          readiness: typeof item.readiness === 'string' ? item.readiness : 'live',
          visibility: typeof item.visibility === 'string' ? item.visibility : 'visible',
          capabilities: { runNow: typeof capabilitiesOf.runNow === 'string' ? capabilitiesOf.runNow : 'none' },
          ...(typeof item.adapterRef === 'string' ? { adapterRef: item.adapterRef } : {})
        })
        if (item.kind === 'official-calendar' || item.kind === 'market-calendar') {
          feeds.push({ feedId: sourceId, providerId })
        }
      }
    }
  }
  const findings = auditSourceRegistries({ catalog, providers, feeds })
  if (findings.length > 0) {
    throw new CapabilityRegistryValidationError(
      `source registry audit failed: ${findings.map((finding) => `${finding.code}:${finding.sourceId}(${finding.detail})`).join('; ')}`
    )
  }
}

/**
 * 生成期守卫：能力 `hooksSwitch` 声明的每个 analysisId 必须在该能力已装配的 hooks
 * 注册表里；未知身份、重复或形状不对都在这里红。
 */
export function analysisHooksSwitchRowsOf(
  capabilityId: string,
  entries: unknown,
  assembledAnalysisIds: ReadonlySet<string>
): readonly CapabilityAnalysisHooksSwitch[] {
  if (!Array.isArray(entries)) {
    throw new CapabilityRegistryValidationError(
      `capability "${capabilityId}" analysis.hooksSwitch 导出必须是数组`
    )
  }
  const seen = new Set<string>()
  const rows: CapabilityAnalysisHooksSwitch[] = []
  for (const raw of entries) {
    if (!isPlainRecord(raw) || typeof raw.analysisId !== 'string' || raw.analysisId.trim().length === 0) {
      throw new CapabilityRegistryValidationError(
        `capability "${capabilityId}" analysis.hooksSwitch 的每一项都必须是 { analysisId: string }`
      )
    }
    const analysisId = raw.analysisId
    if (seen.has(analysisId)) {
      throw new CapabilityRegistryValidationError(
        `capability "${capabilityId}" analysis.hooksSwitch 重复声明 analysisId "${analysisId}"`
      )
    }
    if (!assembledAnalysisIds.has(analysisId)) {
      throw new CapabilityRegistryValidationError(
        `capability "${capabilityId}" analysis.hooksSwitch 声明的身份 "${analysisId}" 未在已装配的 hooks 注册表中`
      )
    }
    seen.add(analysisId)
    rows.push({ capabilityId, analysisId })
  }
  return rows
}

async function collectAnalysisHooksSwitches(
  capabilities: readonly DiscoveredCapability[]
): Promise<readonly CapabilityAnalysisHooksSwitch[]> {
  const rows: CapabilityAnalysisHooksSwitch[] = []
  for (const { directory, manifest } of [...capabilities].sort((left, right) => left.capabilityId.localeCompare(right.capabilityId))) {
    const hooksSwitch = manifest.analysis?.hooksSwitch
    if (hooksSwitch === undefined) continue
    const hooks = manifest.analysis?.hooks
    if (hooks === undefined) {
      throw new CapabilityRegistryValidationError(
        `capability "${manifest.id}" 声明了 analysis.hooksSwitch，但没有 analysis.hooks`
      )
    }
    const hooksModule = (await import(pathToFileURL(resolve(directory, hooks.module)).href)) as Record<string, unknown>
    const contributions = hooksModule[hooks.export]
    if (!Array.isArray(contributions)) {
      throw new CapabilityRegistryValidationError(
        `capability "${manifest.id}" analysis.hooks.export "${hooks.export}" 必须是数组`
      )
    }
    const assembledAnalysisIds = new Set(
      (contributions as AnalysisHookContributionShape[])
        .filter(raw => raw.capabilityId === manifest.id && typeof raw.analysisId === 'string')
        .map(raw => raw.analysisId as string)
    )
    const switchModule = (await import(pathToFileURL(resolve(directory, hooksSwitch.module)).href)) as Record<string, unknown>
    rows.push(...analysisHooksSwitchRowsOf(manifest.id, switchModule[hooksSwitch.export], assembledAnalysisIds))
  }
  return rows
}

async function collectCapabilityAgentRoleExports(
  capabilities: readonly DiscoveredCapability[]
): Promise<readonly Readonly<{ capabilityId: string; module: string; export: string }>[]> {
  const rows: Array<Readonly<{ capabilityId: string; module: string; export: string }>> = []
  for (const { capabilityId, directory } of capabilities) {
    const rolePath = resolve(directory, 'agents/roles.ts')
    if (!existsSync(rolePath)) continue
    const loaded = await import(pathToFileURL(rolePath).href) as Record<string, unknown>
    const candidates = Object.entries(loaded)
      .filter(([, value]) => Array.isArray(value) && value.length > 0
        && value.every((item) => typeof item === 'object' && item !== null
          && typeof (item as { agentId?: unknown }).agentId === 'string'
          && typeof (item as { zodiacKey?: unknown }).zodiacKey === 'string'))
      .map(([name, value]) => ({ name, length: (value as unknown[]).length }))
      .sort((left, right) => right.length - left.length)
    if (candidates.length === 0) continue
    rows.push({ capabilityId, module: `@capabilities/${capabilityId}/agents/roles`, export: candidates[0]!.name })
  }
  return rows
}

export async function buildCapabilityRegistry(workspaceRoot: string): Promise<BuildCapabilityRegistryResult> {
  const capabilities = await discoverCapabilityManifests(workspaceRoot)
  const commonCapabilities = await discoverCommonCapabilityManifests(workspaceRoot)
  const assemblyCapabilities = [...commonCapabilities, ...capabilities]
  validateCapabilityManifests(capabilities, { workspaceRoot })
  auditCapabilitySources(capabilities)
  await auditCapabilityTools(assemblyCapabilities)
  await collectAnalysisHooksSwitches(capabilities)
  const analysisRoleProjectionContent = renderCapabilityAnalysisRoleProjectionFile(
    await collectAnalysisRoleProjection(capabilities)
  )
  const capabilityAgentRolesContent = renderCapabilityAgentRolesFile(
    await collectCapabilityAgentRoleExports(capabilities)
  )
  return {
    capabilities,
    content: renderCapabilityRegistryFile(capabilities),
    settingsLoadersContent: renderCapabilitySettingsLoadersFile(capabilities),
    surfaceLoadersContent: renderCapabilitySurfaceLoadersFile(capabilities),
    windowLoadersContent: renderCapabilityWindowLoadersFile(capabilities),
    workLogActorsContent: renderCapabilityWorkLogActorsFile(capabilities),
    analysisHooksContent: renderCapabilityAnalysisHooksFile(capabilities),
    analysisHooksSwitchesContent: renderCapabilityAnalysisHooksSwitchesFile(capabilities),
    analysisRoleProjectionContent,
    sourceRegistryContent: renderSourceRegistryFile(capabilities),
    capabilityToolsContent: renderCapabilityToolsFile(assemblyCapabilities),
    capabilityJobsContent: renderCapabilityJobsFile(assemblyCapabilities),
    capabilityAssemblyContent: renderCapabilityAssemblyFile(assemblyCapabilities),
    capabilityReadPortsContent: renderCapabilityReadPortsFile(assemblyCapabilities),
    capabilityAgentRolesContent
  }
}

/**
 * 生成 `capabilities/generated/capabilityRegistry.ts`。
 *
 * 幂等：内容与现有文件逐字节相同就不写（不改 mtime），第二次运行返回 `changed: false`。
 */
export async function generateCapabilityRegistry(
  options: GenerateCapabilityRegistryOptions
): Promise<GenerateCapabilityRegistryResult> {
  const { capabilities, content, settingsLoadersContent, surfaceLoadersContent, windowLoadersContent, workLogActorsContent, analysisHooksContent, analysisHooksSwitchesContent, analysisRoleProjectionContent, sourceRegistryContent, capabilityToolsContent, capabilityJobsContent, capabilityAssemblyContent, capabilityReadPortsContent, capabilityAgentRolesContent } = await buildCapabilityRegistry(options.workspaceRoot)
  const outputDir = options.outputDir ?? join(options.workspaceRoot, 'capabilities/generated')
  const filePath = resolve(outputDir, 'capabilityRegistry.ts')
  const settingsLoadersFilePath = resolve(outputDir, 'capabilitySettingsLoaders.ts')
  const surfaceLoadersFilePath = resolve(outputDir, 'capabilitySurfaceLoaders.ts')
  const windowLoadersFilePath = resolve(outputDir, 'capabilityWindowLoaders.ts')
  const workLogActorsFilePath = resolve(outputDir, 'capabilityWorkLogActors.ts')
  const analysisHooksFilePath = resolve(outputDir, 'capabilityAnalysisHooks.ts')
  const analysisHooksSwitchesFilePath = resolve(outputDir, 'analysisHooksSwitches.ts')
  const analysisRoleProjectionFilePath = resolve(outputDir, 'capabilityAnalysisRoleProjection.ts')
  const sourceRegistryFilePath = resolve(outputDir, 'sourceRegistry.ts')
  const capabilityToolsFilePath = resolve(outputDir, 'capabilityTools.ts')
  const capabilityJobsFilePath = resolve(outputDir, 'capabilityJobs.ts')
  const capabilityAssemblyFilePath = resolve(outputDir, 'capabilityAssembly.ts')
  const capabilityReadPortsFilePath = resolve(outputDir, 'capabilityReadPorts.ts')
  const capabilityAgentRolesFilePath = resolve(outputDir, 'capabilityAgentRoles.ts')
  mkdirSync(dirname(filePath), { recursive: true })
  const writeIfChanged = (path: string, next: string): boolean => {
    const previous = existsSync(path) ? readFileSync(path, 'utf8') : undefined
    if (previous === next) return false
    writeFileSync(path, next, 'utf8')
    return true
  }
  const registryChanged = writeIfChanged(filePath, content)
  const loadersChanged = writeIfChanged(settingsLoadersFilePath, settingsLoadersContent)
  const surfaceLoadersChanged = writeIfChanged(surfaceLoadersFilePath, surfaceLoadersContent)
  const windowLoadersChanged = writeIfChanged(windowLoadersFilePath, windowLoadersContent)
  const workLogActorsChanged = writeIfChanged(workLogActorsFilePath, workLogActorsContent)
  const analysisHooksChanged = writeIfChanged(analysisHooksFilePath, analysisHooksContent)
  const analysisHooksSwitchesChanged = writeIfChanged(analysisHooksSwitchesFilePath, analysisHooksSwitchesContent)
  const analysisRoleProjectionChanged = writeIfChanged(analysisRoleProjectionFilePath, analysisRoleProjectionContent)
  const sourceRegistryChanged = writeIfChanged(sourceRegistryFilePath, sourceRegistryContent)
  const capabilityToolsChanged = writeIfChanged(capabilityToolsFilePath, capabilityToolsContent)
  const capabilityJobsChanged = writeIfChanged(capabilityJobsFilePath, capabilityJobsContent)
  const capabilityAssemblyChanged = writeIfChanged(capabilityAssemblyFilePath, capabilityAssemblyContent)
  const capabilityReadPortsChanged = writeIfChanged(capabilityReadPortsFilePath, capabilityReadPortsContent)
  const capabilityAgentRolesChanged = writeIfChanged(capabilityAgentRolesFilePath, capabilityAgentRolesContent)
  return {
    filePath,
    settingsLoadersFilePath,
    surfaceLoadersFilePath,
    windowLoadersFilePath,
    workLogActorsFilePath,
    analysisHooksFilePath,
    analysisHooksSwitchesFilePath,
    analysisRoleProjectionFilePath,
    sourceRegistryFilePath,
    capabilityToolsFilePath,
    capabilityJobsFilePath,
    capabilityAssemblyFilePath,
    capabilityReadPortsFilePath,
    capabilityAgentRolesFilePath,
    changed: registryChanged || loadersChanged || surfaceLoadersChanged || windowLoadersChanged || workLogActorsChanged || analysisHooksChanged || analysisHooksSwitchesChanged || analysisRoleProjectionChanged || sourceRegistryChanged || capabilityToolsChanged || capabilityJobsChanged || capabilityAssemblyChanged || capabilityReadPortsChanged || capabilityAgentRolesChanged,
    capabilityIds: capabilities.map((entry) => entry.capabilityId)
  }
}
