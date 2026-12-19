import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { discoverCapabilityManifests, type DiscoveredCapability } from './scan'
import {
  renderCapabilityRegistryFile, renderCapabilitySettingsLoadersFile, renderCapabilitySurfaceLoadersFile,
  renderCapabilityWorkLogActorsFile, renderSourceRegistryFile
} from './render'
import { CapabilityRegistryValidationError, validateCapabilityManifests } from './validate'
import { auditSourceRegistries, type CalendarFeedView, type CatalogView, type ProviderSourceView } from './sourceAudit'

/** 生成物相对仓库根的路径（脚本与守卫共用同一常数）。 */
export const CAPABILITY_REGISTRY_PATH = 'capabilities/generated/capabilityRegistry.ts'
/** 渲染层设置装载表（按 `settings[].component` 懒加载各包 `ui/index.ts` 的同名导出）。 */
export const CAPABILITY_SETTINGS_LOADERS_PATH = 'capabilities/generated/capabilitySettingsLoaders.ts'
/** 渲染层能力入口装载表（按 `surfaces[].component` 懒加载各包 `ui/index.ts` 的薄入口）。 */
export const CAPABILITY_SURFACE_LOADERS_PATH = 'capabilities/generated/capabilitySurfaceLoaders.ts'
/** 能力包工作记录 actor 声明汇总（按主代理人顺序排）。 */
export const CAPABILITY_WORK_LOG_ACTORS_PATH = 'capabilities/generated/capabilityWorkLogActors.ts'
/** 源项条目聚合（各能力 manifest.sources 投影出 catalog 与 provider 源项段）。 */
export const CAPABILITY_SOURCE_REGISTRY_PATH = 'capabilities/generated/sourceRegistry.ts'

export interface BuildCapabilityRegistryResult {
  capabilities: readonly DiscoveredCapability[]
  content: string
  settingsLoadersContent: string
  surfaceLoadersContent: string
  workLogActorsContent: string
  sourceRegistryContent: string
}

export interface GenerateCapabilityRegistryOptions {
  workspaceRoot: string
  outputDir?: string
}

export interface GenerateCapabilityRegistryResult {
  filePath: string
  settingsLoadersFilePath: string
  surfaceLoadersFilePath: string
  workLogActorsFilePath: string
  sourceRegistryFilePath: string
  changed: boolean
  capabilityIds: readonly string[]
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

export async function buildCapabilityRegistry(workspaceRoot: string): Promise<BuildCapabilityRegistryResult> {
  const capabilities = await discoverCapabilityManifests(workspaceRoot)
  validateCapabilityManifests(capabilities, { workspaceRoot })
  auditCapabilitySources(capabilities)
  return {
    capabilities,
    content: renderCapabilityRegistryFile(capabilities),
    settingsLoadersContent: renderCapabilitySettingsLoadersFile(capabilities),
    surfaceLoadersContent: renderCapabilitySurfaceLoadersFile(capabilities),
    workLogActorsContent: renderCapabilityWorkLogActorsFile(capabilities),
    sourceRegistryContent: renderSourceRegistryFile(capabilities)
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
  const { capabilities, content, settingsLoadersContent, surfaceLoadersContent, workLogActorsContent, sourceRegistryContent } = await buildCapabilityRegistry(options.workspaceRoot)
  const outputDir = options.outputDir ?? join(options.workspaceRoot, 'capabilities/generated')
  const filePath = resolve(outputDir, 'capabilityRegistry.ts')
  const settingsLoadersFilePath = resolve(outputDir, 'capabilitySettingsLoaders.ts')
  const surfaceLoadersFilePath = resolve(outputDir, 'capabilitySurfaceLoaders.ts')
  const workLogActorsFilePath = resolve(outputDir, 'capabilityWorkLogActors.ts')
  const sourceRegistryFilePath = resolve(outputDir, 'sourceRegistry.ts')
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
  const workLogActorsChanged = writeIfChanged(workLogActorsFilePath, workLogActorsContent)
  const sourceRegistryChanged = writeIfChanged(sourceRegistryFilePath, sourceRegistryContent)
  return {
    filePath,
    settingsLoadersFilePath,
    surfaceLoadersFilePath,
    workLogActorsFilePath,
    sourceRegistryFilePath,
    changed: registryChanged || loadersChanged || surfaceLoadersChanged || workLogActorsChanged || sourceRegistryChanged,
    capabilityIds: capabilities.map((entry) => entry.capabilityId)
  }
}
