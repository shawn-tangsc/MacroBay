/**
 * 显著变化比对的**纯身份件**：跨能力/产品共用的三个小件（2026-12-19 从产品
 * `analysis/significanceChangeMatcher.ts` 原样上移）。
 *
 * 只放这三个——`diffSignificance` 等分析口径仍留在产品；这里放的是 provider 发布策略等
 * 能力包也要用的「身份键 / 首次见到窗口」。
 */

/** `domain|subject|metric|eventKey` — the identity that survives collection churn. */
export type PreviousFactKey = string

/**
 * How long after its scheduled time a high-importance release we had never seen still counts as
 * news. Bounded to a day on purpose: a first sync of a long month must not replay weeks of
 * history into the model, and the significance policy still filters to high importance.
 */
export const firstSeenReleaseWindowMs = 24 * 60 * 60 * 1_000

export function semanticKeyOf(domain: string, subject: string, metric: string, eventKey: string): PreviousFactKey {
  return [domain, subject, metric, eventKey].join('|')
}
