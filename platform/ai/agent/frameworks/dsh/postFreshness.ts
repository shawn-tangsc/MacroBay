/**
 * 时效判据（用户 2026-12-14：2026 年 1 月的旧闻直接驳回）——**只在这里算一次**。
 *
 * 「热度」不是感觉，是**事件发生时间**与现在的时间差；**素材发布时间不是事件时间**
 * （真样本 item-binance-square-news:398555506364988：发布 12-14、事件 01-10，
 * 按发布算就是 0 天，旧闻会被放行）。
 * 时效线：默认 72 小时；政策／监管文件、财报放宽到 7 天，没有第三类例外。
 */
export const FRESH_HOURS_DEFAULT = 72
export const FRESH_HOURS_POLICY_OR_EARNINGS = 24 * 7

/** 从正文里认**事件发生时间**（只认确定性形状）：`事件发生时间/事件时间：…` 行，其次正文里的日期。 */
export function eventTimeOf(text: string): string | undefined {
  const line = /事件(?:发生)?时间\s*[：:]\s*(\d{4}-\d{2}-\d{2}(?:[T ][\d:.+Z-]*)?)/u.exec(text)
  if (line?.[1] !== undefined) return line[1]
  const iso = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)/u.exec(text)
  if (iso?.[1] !== undefined) return iso[1]
  const cn = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/u.exec(text)
  if (cn !== null) return `${cn[1]}-${String(Number(cn[2])).padStart(2, '0')}-${String(Number(cn[3])).padStart(2, '0')}`
  return undefined
}

/** 政策／监管文件、财报：只有这两类放宽到 7 天。 */
export function isPolicyOrEarnings(text: string): boolean {
  return /政策|监管|财报|earnings|regulat|policy/iu.test(text)
}

export type FreshnessVerdict =
  | Readonly<{ state: 'fresh' | 'stale'; eventTime: string; days: number }>
  | Readonly<{ state: 'unknown' }>

/** 算一次时效：认不出事件时间就是 `unknown`（不阻断，但要标注「时效未判」）。 */
export function freshnessOf(input: Readonly<{ text: string; now: number }>): FreshnessVerdict {
  const eventTime = eventTimeOf(input.text)
  if (eventTime === undefined) return { state: 'unknown' }
  const at = Date.parse(eventTime)
  if (!Number.isFinite(at)) return { state: 'unknown' }
  const hours = (input.now - at) / 3_600_000
  const limit = isPolicyOrEarnings(input.text) ? FRESH_HOURS_POLICY_OR_EARNINGS : FRESH_HOURS_DEFAULT
  return {
    state: hours > limit ? 'stale' : 'fresh',
    eventTime: eventTime.slice(0, 10),
    days: Math.max(0, Math.floor(hours / 24))
  }
}
