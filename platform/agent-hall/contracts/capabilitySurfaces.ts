/**
 * 能力注册表 → 殿 surfaces 端口（C7-1，设计 §11.2.3 / §11.2.5）。
 *
 * 适配器只认声明事实：`capabilities/<pkg>/capability.manifest.ts` 的 `surfaces[]`。
 * - 缺 `component` 或缺双语 `title` 的 surface **直接跳过**（不暴露 → `detail-only`）；
 * - `component` 字符串 = 包内相对路径，导出名 = 文件名（`./ui/cockpit/CockpitDrawer` → `CockpitDrawer`）；
 * - 也接受 `{ module, export }`；
 * - 没有声明的能力 = 空列表；端口没注册时由 `hallSurfaceEntryOf` 统一回落 `detail-only`。
 */
import { capabilityRegistry } from '@capabilities/generated/capabilityRegistry'
import type { CapabilitySurfaceDeclaration } from '@platform/capability-registry/types'

import {
  registerHallSurfacesPort,
  type HallSurfaceDeclaration,
  type HallSurfaceKind,
  type HallSurfacesPort,
  type HallSurfaceTitle
} from './surfaces'

export type CapabilitySurfacesRegistryEntry = Readonly<{
  id: string
  declaration: Readonly<{ surfaces?: readonly CapabilitySurfaceDeclaration[] }>
}>

const EMPTY: readonly HallSurfaceDeclaration[] = Object.freeze([])

function titleOf(value: unknown): HallSurfaceTitle | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const zh = record['zh-CN']
  const en = record['en-US']
  if (typeof zh !== 'string' || zh.trim() === '' || typeof en !== 'string' || en.trim() === '') return undefined
  return Object.freeze({ 'zh-CN': zh, 'en-US': en })
}

function componentOf(value: CapabilitySurfaceDeclaration['component']): HallSurfaceDeclaration['component'] | undefined {
  if (typeof value === 'string') {
    const raw = value.trim()
    if (raw === '') return undefined
    const normalised = raw.replace(/^\.\//u, '').replace(/\\/gu, '/').replace(/\.[cm]?[jt]sx?$/u, '')
    const name = normalised.split('/').at(-1)
    if (name === undefined || name === '') return undefined
    return Object.freeze({ module: raw, export: name })
  }
  if (value !== null && typeof value === 'object') {
    const moduleName = (value as { module?: unknown }).module
    const exportName = (value as { export?: unknown }).export
    if (typeof moduleName === 'string' && moduleName.trim() !== '' && typeof exportName === 'string' && exportName.trim() !== '') {
      return Object.freeze({ module: moduleName, export: exportName })
    }
  }
  return undefined
}

function kindOf(value: unknown): HallSurfaceKind | undefined {
  return value === 'drawer' || value === 'panel' ? value : undefined
}

function declarationOf(capabilityId: string, surface: CapabilitySurfaceDeclaration): HallSurfaceDeclaration | undefined {
  const title = titleOf(surface.title)
  const component = componentOf(surface.component)
  const kind = kindOf(surface.kind)
  if (title === undefined || component === undefined || kind === undefined) return undefined
  const entrypoints = surface.data?.entrypoints
  const data = Array.isArray(entrypoints) && entrypoints.length > 0
    ? Object.freeze({ entrypoints: Object.freeze(entrypoints.filter((item): item is string => typeof item === 'string')) })
    : undefined
  return Object.freeze({
    id: surface.id,
    capabilityId,
    kind,
    title,
    component,
    ...(data === undefined ? {} : { data }),
    ...(surface.primary === true ? { primary: true } : {})
  })
}

/** 纯函数：任意注册表（测试可注入假表）→ 只读端口；缺 component/title 的 surface 不出现。 */
export function capabilitySurfacesPortFromRegistry(
  entries: readonly CapabilitySurfacesRegistryEntry[] = capabilityRegistry as unknown as readonly CapabilitySurfacesRegistryEntry[]
): HallSurfacesPort {
  const byCapability = new Map<string, readonly HallSurfaceDeclaration[]>()
  for (const entry of entries) {
    const surfaces: HallSurfaceDeclaration[] = []
    for (const raw of entry.declaration.surfaces ?? []) {
      const declaration = declarationOf(entry.id, raw)
      if (declaration !== undefined) surfaces.push(declaration)
    }
    byCapability.set(entry.id, Object.freeze(surfaces))
  }
  return Object.freeze({
    surfacesOf: (capabilityId: string) => byCapability.get(capabilityId) ?? EMPTY
  })
}

/** 启动装配期唯一一次注册（生产调用只在这里）。 */
export function registerCapabilitySurfacesPort(
  entries: readonly CapabilitySurfacesRegistryEntry[] = capabilityRegistry as unknown as readonly CapabilitySurfacesRegistryEntry[]
): void {
  registerHallSurfacesPort(capabilitySurfacesPortFromRegistry(entries))
}
