import type { ReactElement } from 'react'

import type { ZodiacActorKey } from '../../../../contracts/workLog'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'

/**
 * 殿详情的**内容槽注册表**（用户 2026-12-11）：外壳一套、内容各自实现。
 *
 * 每类任务（按 `detailKindOf`：现在用主 actorKey，analog 于 workKind）各自注册一个渲染器；
 * **没有注册就显示空态**，外壳绝不硬套别的类型的字段。
 * 字段口径归各模块自己——注册表只认「键 → 渲染器」。
 */
export type DetailContentRenderer = (
  detail: WorkLogDetail,
  resolveText: (key: string, params?: Record<string, string | number>) => string
) => ReactElement | null

const contents = new Map<string, DetailContentRenderer>()

/** 详情属于哪一类：取这一条工作的主 actorKey（12 生肖各自一类）。 */
export function detailKindOf(detail: WorkLogDetail): string {
  return detail.items[0]?.actorKey ?? 'unknown'
}

export function registerZodiacHallDetailContent(kind: string, renderer: DetailContentRenderer): void {
  if (kind.trim() === '') throw new Error('zodiac-hall-detail-kind-required')
  contents.set(kind, renderer)
}

export function resolveZodiacHallDetailContent(kind: string): DetailContentRenderer | undefined {
  return contents.get(kind)
}

export function resetZodiacHallDetailContentsForTest(): void {
  contents.clear()
}

export function listZodiacHallDetailKinds(): readonly string[] {
  return [...contents.keys()].sort()
}
