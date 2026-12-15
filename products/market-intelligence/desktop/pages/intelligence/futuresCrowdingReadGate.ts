import { createFuturesCrowdingRequestCache } from './futuresCrowdingRequestCache'

/**
 * 三项按需读共用的一台「合并器」：同一资产同一个小时桶、60 秒内只发一次请求。
 * 一个实例在这里，三个 hook 都走它——分开建三个就各自算各的，预算仍是 6 次/轮。
 */
export const futuresCrowdingReadGate = createFuturesCrowdingRequestCache()

/** 用例之间要清空：模块级缓存会跨挂载保留（这本来就是它的用途）。 */
export function clearFuturesCrowdingReadGate(): void {
  futuresCrowdingReadGate.clear()
}

/** 读数的键：方法 + 资产 + 小时桶。hourMs 与契约的 `barMs` 同一个量级。 */
export function futuresCrowdingReadKey(method: string, asset: string, asOf: string, hourMs = 3_600_000): string {
  const ms = Date.parse(asOf)
  const bucket = Number.isFinite(ms) ? Math.floor(ms / hourMs) : 0
  return `${method}:${asset}:${bucket}`
}
