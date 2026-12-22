import { hallSurfaceEntryOf, type HallSurfaceDeclaration } from '@platform/agent-hall/contracts/surfaces'
import type { GeneratedProductMenuEntry } from '@platform/product-registry/types'

/**
 * 首页能力节点的落点解析（壳内唯一一份）：
 *  - 有隐藏产品页路由（申猴等现状）→ 沿用既有隐藏页导航；
 *  - 没有隐藏页 → 按能力的 surface 声明打开抽屉（午马等）；
 *  - `choose` / `detail-only` 不成为可点节点，不造假控件。
 */
export type HomeCapabilityEntry =
  | Readonly<{ kind: 'hidden-page'; routePath: string }>
  | Readonly<{ kind: 'surface'; declaration: HallSurfaceDeclaration }>

/** 从生成注册表建「能力 id → 隐藏页路由」表；壳层不写任何能力名或路由字面量。 */
export function hiddenCapabilityRoutesOf(
  productMenuEntries: readonly GeneratedProductMenuEntry[]
): ReadonlyMap<string, string> {
  const routes = new Map<string, string>()
  for (const entry of productMenuEntries) {
    if (entry.hidden === true && entry.capabilityId !== undefined) {
      routes.set(entry.capabilityId, entry.routePath)
    }
  }
  return routes
}

export function homeCapabilityEntryOf(
  capabilityId: string,
  hiddenRoutes: ReadonlyMap<string, string>
): HomeCapabilityEntry | undefined {
  const routePath = hiddenRoutes.get(capabilityId)
  if (routePath !== undefined) return Object.freeze({ kind: 'hidden-page' as const, routePath })
  const entry = hallSurfaceEntryOf(capabilityId)
  if (entry.state !== 'open') return undefined
  return Object.freeze({ kind: 'surface' as const, declaration: entry.surface })
}
