import type { ReactElement } from 'react'

import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'

/**
 * 殿详情的**内容槽注册表**（用户 2026-12-11）：外壳一套、内容各自实现。
 *
 * 2026-12-13 真机回归后改成**两张表**（Chief 定的改法）：
 * ```
 * defaults   殿自己的默认实现（12 类的通用格子、子鼠市场状态、申猴新闻分析、小道童自测）
 * overrides  业务线自己的内容页（发稿线的蛇槽：askbot: / postgen: 分派）
 * ```
 * 解析永远是 **overrides 优先**——注册顺序不影响结果。此前两张表混在一张里，只靠
 * 「defaults 先登记、模块后覆盖」的 import 顺序；HMR 只重跑被改的模块、或将来多 import 一次，
 * 默认实现就把业务内容页盖回去（真机 19:3x：抽屉里只剩「关于〈…〉的帖子」）。
 * 字段口径归各模块自己——注册表只认「键 → 渲染器」。
 */
export type DetailContentRenderer = (
  detail: WorkLogDetail,
  resolveText: (key: string, params?: Record<string, string | number>) => string
) => ReactElement | null

const defaults = new Map<string, DetailContentRenderer>()
const overrides = new Map<string, DetailContentRenderer>()

/** 详情属于哪一类：取这一条工作的主 actorKey（12 生肖各自一类）。 */
export function detailKindOf(detail: WorkLogDetail): string {
  return detail.items[0]?.actorKey ?? 'unknown'
}

/** 殿自己的默认实现（12 类通用格子等）。重复登记同一键时后写覆盖先写。 */
export function registerZodiacHallDetailDefault(kind: string, renderer: DetailContentRenderer): void {
  if (kind.trim() === '') throw new Error('zodiac-hall-detail-kind-required')
  defaults.set(kind, renderer)
}

/** 业务线自己的内容页。重复登记同一键时后写覆盖先写；相对 defaults **永远优先**。 */
export function registerZodiacHallDetailContent(kind: string, renderer: DetailContentRenderer): void {
  if (kind.trim() === '') throw new Error('zodiac-hall-detail-kind-required')
  overrides.set(kind, renderer)
}

export function resolveZodiacHallDetailContent(kind: string): DetailContentRenderer | undefined {
  return overrides.get(kind) ?? defaults.get(kind)
}

/** 只要殿的默认实现（业务覆盖想「暂时不自排、退回默认」时用它，别自己造一份）。 */
export function resolveZodiacHallDetailDefault(kind: string): DetailContentRenderer | undefined {
  return defaults.get(kind)
}

export function resetZodiacHallDetailContentsForTest(): void {
  defaults.clear()
  overrides.clear()
}

/** 已登记的键（两张表的并集，给诊断用）。 */
export function listZodiacHallDetailKinds(): readonly string[] {
  return [...new Set([...overrides.keys(), ...defaults.keys()])].sort()
}

/** 用例用：查这个键是业务覆盖还是默认实现（`override` / `default` / `none`）。 */
export function zodiacHallDetailLayerOf(kind: string): 'override' | 'default' | 'none' {
  if (overrides.has(kind)) return 'override'
  return defaults.has(kind) ? 'default' : 'none'
}
