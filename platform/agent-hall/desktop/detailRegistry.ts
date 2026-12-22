/**
 * 殿详情的**内容槽注册表**（§9.8.2，B2 从产品搬进平台）：壳给骨架、业务注册内容。
 *
 * 两张表（2026-12-13 真机回归后的口径）：
 * ```
 * defaults   殿自己的默认实现（按声明画通用字段）
 * overrides  业务线的详情内容页
 * ```
 * 解析永远是 **overrides 优先**——注册顺序不影响结果。字段口径归各模块自己——注册表只认「键 → 渲染器」。
 */
import type { ReactElement } from 'react'

import type { WorkLogDetail } from '../read/workLogShapes'

/** 详情内容的形状：骨架只认通用记录投影，不认识任何业务详情类型。 */
export type HallDetailView = WorkLogDetail

export type HallDetailRenderer = (
  detail: HallDetailView,
  resolveText: (key: string, params?: Record<string, string | number>) => string
) => ReactElement | null

const defaults = new Map<string, HallDetailRenderer>()
const overrides = new Map<string, HallDetailRenderer>()

/**
 * kind 取**所属主代理人**（§9.8.3）：小弟写的行点开后画它所属主代理人那一页。
 * `leadOf` 是名册端口那个函数（同一处推导，不许界面各算一遍）；查不到才退回 actorKey。
 */
export function hallDetailKindOf(actorKey: string | undefined, leadOf?: (actorKey: string) => string | undefined): string {
  if (actorKey === undefined || actorKey === '') return 'unknown'
  return leadOf?.(actorKey) ?? actorKey
}

/** 殿自己的默认实现。重复登记同一键时后写覆盖先写。 */
export function registerHallDetailDefault(kind: string, renderer: HallDetailRenderer): void {
  if (kind.trim() === '') throw new Error('agent-hall-detail-kind-required')
  defaults.set(kind, renderer)
}

/** 业务线自己的内容页。重复登记同一键时后写覆盖先写；相对 defaults **永远优先**。 */
export function registerHallDetailContent(kind: string, renderer: HallDetailRenderer): void {
  if (kind.trim() === '') throw new Error('agent-hall-detail-kind-required')
  overrides.set(kind, renderer)
}

export function resolveHallDetailContent(kind: string): HallDetailRenderer | undefined {
  return overrides.get(kind) ?? defaults.get(kind)
}

/** 只要殿的默认实现（业务覆盖想「暂时不自排、退回默认」时用它，别自己造一份）。 */
export function resolveHallDetailDefault(kind: string): HallDetailRenderer | undefined {
  return defaults.get(kind)
}

/** 重置口只给用例（生产不许清表）。 */
export function resetHallDetailContentsForTest(): void {
  defaults.clear()
  overrides.clear()
}

/** 已登记的键（两张表的并集，给诊断用）。 */
export function listHallDetailKinds(): readonly string[] {
  return [...new Set([...overrides.keys(), ...defaults.keys()])].sort()
}

/** 查这个键是业务覆盖还是默认实现（`override` / `default` / `none`）。 */
export function hallDetailLayerOf(kind: string): 'override' | 'default' | 'none' {
  if (overrides.has(kind)) return 'override'
  return defaults.has(kind) ? 'default' : 'none'
}
