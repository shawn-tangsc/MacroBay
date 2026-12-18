import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { discoverCapabilityManifests, type DiscoveredCapability } from './scan'
import { renderCapabilityRegistryFile } from './render'
import { validateCapabilityManifests } from './validate'

/** 生成物相对仓库根的路径（脚本与守卫共用同一常数）。 */
export const CAPABILITY_REGISTRY_PATH = 'capabilities/generated/capabilityRegistry.ts'

export interface BuildCapabilityRegistryResult {
  capabilities: readonly DiscoveredCapability[]
  content: string
}

export interface GenerateCapabilityRegistryOptions {
  workspaceRoot: string
  outputDir?: string
}

export interface GenerateCapabilityRegistryResult {
  filePath: string
  changed: boolean
  capabilityIds: readonly string[]
}

/** 扫描 + 校验 + 渲染出文本（不写盘；G8 守卫用它算期望值）。 */
export async function buildCapabilityRegistry(workspaceRoot: string): Promise<BuildCapabilityRegistryResult> {
  const capabilities = await discoverCapabilityManifests(workspaceRoot)
  validateCapabilityManifests(capabilities, { workspaceRoot })
  return { capabilities, content: renderCapabilityRegistryFile(capabilities) }
}

/**
 * 生成 `capabilities/generated/capabilityRegistry.ts`。
 *
 * 幂等：内容与现有文件逐字节相同就不写（不改 mtime），第二次运行返回 `changed: false`。
 */
export async function generateCapabilityRegistry(
  options: GenerateCapabilityRegistryOptions
): Promise<GenerateCapabilityRegistryResult> {
  const { capabilities, content } = await buildCapabilityRegistry(options.workspaceRoot)
  const outputDir = options.outputDir ?? join(options.workspaceRoot, 'capabilities/generated')
  const filePath = resolve(outputDir, 'capabilityRegistry.ts')
  mkdirSync(dirname(filePath), { recursive: true })
  const previous = existsSync(filePath) ? readFileSync(filePath, 'utf8') : undefined
  const changed = previous !== content
  if (changed) writeFileSync(filePath, content, 'utf8')
  return { filePath, changed, capabilityIds: capabilities.map((entry) => entry.capabilityId) }
}
