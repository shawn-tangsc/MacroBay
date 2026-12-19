import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { discoverCapabilityManifests, type DiscoveredCapability } from './scan'
import {
  renderCapabilityRegistryFile, renderCapabilitySettingsLoadersFile, renderCapabilitySurfaceLoadersFile,
  renderCapabilityWorkLogActorsFile
} from './render'
import { validateCapabilityManifests } from './validate'

/** 生成物相对仓库根的路径（脚本与守卫共用同一常数）。 */
export const CAPABILITY_REGISTRY_PATH = 'capabilities/generated/capabilityRegistry.ts'
/** 渲染层设置装载表（按 `settings[].component` 懒加载各包 `ui/index.ts` 的同名导出）。 */
export const CAPABILITY_SETTINGS_LOADERS_PATH = 'capabilities/generated/capabilitySettingsLoaders.ts'
/** 渲染层能力入口装载表（按 `surfaces[].component` 懒加载各包 `ui/index.ts` 的薄入口）。 */
export const CAPABILITY_SURFACE_LOADERS_PATH = 'capabilities/generated/capabilitySurfaceLoaders.ts'
/** 能力包工作记录 actor 声明汇总（按主代理人顺序排）。 */
export const CAPABILITY_WORK_LOG_ACTORS_PATH = 'capabilities/generated/capabilityWorkLogActors.ts'

export interface BuildCapabilityRegistryResult {
  capabilities: readonly DiscoveredCapability[]
  content: string
  settingsLoadersContent: string
  surfaceLoadersContent: string
  workLogActorsContent: string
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
  changed: boolean
  capabilityIds: readonly string[]
}

/** 扫描 + 校验 + 渲染出文本（不写盘；G8 守卫用它算期望值）。 */
export async function buildCapabilityRegistry(workspaceRoot: string): Promise<BuildCapabilityRegistryResult> {
  const capabilities = await discoverCapabilityManifests(workspaceRoot)
  validateCapabilityManifests(capabilities, { workspaceRoot })
  return {
    capabilities,
    content: renderCapabilityRegistryFile(capabilities),
    settingsLoadersContent: renderCapabilitySettingsLoadersFile(capabilities),
    surfaceLoadersContent: renderCapabilitySurfaceLoadersFile(capabilities),
    workLogActorsContent: renderCapabilityWorkLogActorsFile(capabilities)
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
  const { capabilities, content, settingsLoadersContent, surfaceLoadersContent, workLogActorsContent } = await buildCapabilityRegistry(options.workspaceRoot)
  const outputDir = options.outputDir ?? join(options.workspaceRoot, 'capabilities/generated')
  const filePath = resolve(outputDir, 'capabilityRegistry.ts')
  const settingsLoadersFilePath = resolve(outputDir, 'capabilitySettingsLoaders.ts')
  const surfaceLoadersFilePath = resolve(outputDir, 'capabilitySurfaceLoaders.ts')
  const workLogActorsFilePath = resolve(outputDir, 'capabilityWorkLogActors.ts')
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
  return {
    filePath,
    settingsLoadersFilePath,
    surfaceLoadersFilePath,
    workLogActorsFilePath,
    changed: registryChanged || loadersChanged || surfaceLoadersChanged || workLogActorsChanged,
    capabilityIds: capabilities.map((entry) => entry.capabilityId)
  }
}
