/**
 * **补值最多往回一个月**（用户 2026-12-15：「补值最多补往前一个月」）。
 *
 * 唯一判据：三条补值路（自动队列准入、手动补采、时刻/官网补全）都调它，不许各写一套窗口。
 * 基准是**事件发布日**（`releaseAt` / `scheduledDate`）与「今天」相差 ≤ 30 天、不是写入时刻：
 * 补的是那一期发布缺的数，离发布越远越没有补的意义。
 *
 * 解析不出日期时**放行**（不拿「读不到」当「过期」把真活挡掉）。这只是**上限**：
 * 现有更紧的窗（值回补 24 小时截止、共识「发布前 24h 起 / 发布后 10min 止」、手动只补今天）照旧生效。
 *
 * 单独成文件只为一件事：`marketCalendarWebBackfill.ts` 已贴 500 行门禁，判据挪出来才装得下。
 */
export const backfillMaximumAgeMs = 30 * 24 * 60 * 60 * 1000

export function isWithinBackfillMaximumAge(releaseAt: string | undefined, nowMs: number): boolean {
  if (releaseAt === undefined) return true
  const released = Date.parse(releaseAt)
  if (!Number.isFinite(released) || !Number.isFinite(nowMs)) return true
  return nowMs - released <= backfillMaximumAgeMs
}
