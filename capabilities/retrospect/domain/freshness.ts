/**
 * 新鲜度单一计算（技术设计 §4.2 / §11.8；PRD §5.5）。
 *
 * - 手动档：不判过期，只保留上次成功更新时间；有时点为 fresh，时点缺失/不可解析为 unknown；
 * - 均衡 / 实时档：超过该档刷新周期的 2 倍没有成功更新才 stale；
 * - 同一策略与时刻只有这一处计算结果，界面只读不自己判过期。
 */
import type { Freshness, SyncPolicy } from '../contracts/states'

/** 各档账户快照刷新周期（用户 2026-12-24 定：均衡/实时均 5 分钟；手动不定时）。 */
export const SNAPSHOT_REFRESH_INTERVAL_MS: Readonly<Record<SyncPolicy, number | null>> = Object.freeze({
  manual: null,
  balanced: 5 * 60_000,
  realtime: 5 * 60_000
})

/** 超过刷新周期 2 倍判过期；手动档不判过期，返回 null。 */
export function freshnessThresholdMs(policy: SyncPolicy): number | null {
  const interval = SNAPSHOT_REFRESH_INTERVAL_MS[policy]
  return interval === null ? null : interval * 2
}

export function computeFreshness(
  policy: SyncPolicy,
  observedAt: string | null,
  now: string
): Freshness {
  if (observedAt === null || observedAt === '') return 'unknown'
  const observedMs = Date.parse(observedAt)
  const nowMs = Date.parse(now)
  if (!Number.isFinite(observedMs) || !Number.isFinite(nowMs)) return 'unknown'
  const threshold = freshnessThresholdMs(policy)
  if (threshold === null) return 'fresh'
  return nowMs - observedMs > threshold ? 'stale' : 'fresh'
}
