import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { CapabilityManifest } from './types'

/**
 * 显式排除的能力目录名（不是能力包）：
 * - `data-sources`：站点级底座（与十二包同级但无 lead / manifest）；
 * - `settings-hub`：设置抽屉通用能力（类 data-sources：无 lead / manifest、只给渲染层）；
 * - `shared-skills`：跨包共享技能；
 * - `generated`：构建期生成物（注册表自己）；
 * - `_template`：保留的目录模板名（按 capability-authoring §8 与 data-sources 同一排除）。
 */
export const EXCLUDED_CAPABILITY_DIRECTORIES: ReadonlySet<string> = new Set([
  'data-sources',
  'settings-hub',
  'shared-skills',
  'generated',
  '_template'
])

export interface DiscoveredCapability {
  capabilityId: string
  directory: string
  manifestPath: string
  manifest: CapabilityManifest
  /** 该能力 manifest 导出的工作记录（殿）声明导出名；没有声明时不带。 */
  workLogActorExport?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isManifestLike(value: unknown): value is CapabilityManifest {
  return isRecord(value) && typeof value.id === 'string' && typeof value.version === 'number' && isRecord(value.name)
}

/** 工作记录 actor 声明形状（只用来在 manifest 的导出里找到它；数据本身由平台契约校验）。 */
function isActorDeclarationLike(value: unknown): boolean {
  return isRecord(value)
    && typeof value.actorKey === 'string'
    && typeof value.enabled === 'boolean'
    && typeof value.payloadSchemaVersion === 'number'
    && isRecord(value.payload)
    && Array.isArray(value.titleKeys)
    && Array.isArray(value.eventKinds)
}

function findActorDeclarationExport(module: Record<string, unknown>, capabilityId: string): string | undefined {
  const names = Object.entries(module)
    .filter(([, value]) => isActorDeclarationLike(value))
    .map(([name]) => name)
  if (names.length === 0) return undefined
  if (names.length > 1) {
    throw new Error(
      `capabilities/${capabilityId}/capability.manifest.ts 导出了多个工作记录 actor 声明：${names.join(', ')}`
    )
  }
  return names[0]
}

/**
 * 取 manifest：优先约定的 `capability` / `manifest` 命名导出；否则在模块的全部 manifest-like
 * 导出里找，唯一一个即用它（现有 `eventWatchCapabilityManifest` / `weMediaCapabilityManifest`
 * 都按这个规则发现）。一个都没有、或有多个无法唯一确定时报错。
 */
function pickManifestExport(module: Record<string, unknown>, capabilityId: string): CapabilityManifest {
  const named = module.capability ?? module.manifest
  if (isManifestLike(named)) return named

  const candidates = Object.entries(module)
    .filter((entry): entry is [string, CapabilityManifest] => isManifestLike(entry[1]))
  if (candidates.length === 1) return candidates[0]![1]
  const matching = candidates.filter(([, manifest]) => manifest.id === capabilityId)
  if (matching.length === 1) return matching[0]![1]
  if (candidates.length === 0) {
    throw new Error(
      `capabilities/${capabilityId}/capability.manifest.ts 没有导出 manifest 对象（需同时含 id / version / name）`
    )
  }
  throw new Error(
    `capabilities/${capabilityId}/capability.manifest.ts 导出了多个 manifest 对象：`
    + candidates.map(([name]) => name).join(', ')
  )
}

/** 按 manifest 发现能力包：没有 manifest 的目录不当能力包、静默跳过。 */
export async function discoverCapabilityManifests(workspaceRoot: string): Promise<DiscoveredCapability[]> {
  const capabilitiesRoot = resolve(workspaceRoot, 'capabilities')
  if (!existsSync(capabilitiesRoot)) return []

  const entries = readdirSync(capabilitiesRoot, { withFileTypes: true })
  const discovered: DiscoveredCapability[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (EXCLUDED_CAPABILITY_DIRECTORIES.has(entry.name)) continue
    const capabilityId = entry.name
    const directory = resolve(capabilitiesRoot, capabilityId)
    const manifestPath = resolve(directory, 'capability.manifest.ts')
    if (!existsSync(manifestPath)) continue

    const module = (await import(pathToFileURL(manifestPath).href)) as Record<string, unknown>
    const workLogActorExport = findActorDeclarationExport(module, capabilityId)
    discovered.push({
      capabilityId,
      directory,
      manifestPath,
      manifest: pickManifestExport(module, capabilityId),
      ...(workLogActorExport === undefined ? {} : { workLogActorExport })
    })
  }
  return discovered.sort((left, right) => left.capabilityId.localeCompare(right.capabilityId))
}

/** 读取显式排除但参与平台自动装配的 common 能力 manifest（如 data-sources）。 */
export async function discoverCommonCapabilityManifests(workspaceRoot: string): Promise<DiscoveredCapability[]> {
  const capabilitiesRoot = resolve(workspaceRoot, 'capabilities')
  const discovered: DiscoveredCapability[] = []
  for (const capabilityId of ['data-sources']) {
    const directory = resolve(capabilitiesRoot, capabilityId)
    const manifestPath = resolve(directory, 'capability.manifest.ts')
    if (!existsSync(manifestPath)) continue
    const module = (await import(pathToFileURL(manifestPath).href)) as Record<string, unknown>
    discovered.push({ capabilityId, directory, manifestPath, manifest: pickManifestExport(module, capabilityId) })
  }
  return discovered
}
