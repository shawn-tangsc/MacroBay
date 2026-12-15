/**
 * **会期行不是一次「发布」**（用户 2026-12-09，Chief 定）：`US.FOMC.<日期>` 这类
 * `time_precision='date'` 的央行活动只有会期日、没有公布时刻。它在当月格名字位里会和
 * 同一天有时刻的政策声明并排，读者读成「利率时间差了一天」。
 *
 * 判据只有这一处：**日期型 + 央行活动**。月格名字位（`cellCountParts`、`filterVisibleByTier`）
 * 与当日列表都不各判一遍；当日列表照旧列它（时间位写「会期（无公布时刻）」），只是不占名字位。
 * 决议那条（`evt.monetary-policy-statement`）有时刻，不受影响——它仍然有名字。
 */
export function isSessionOnlyCalendarEvent(event: Readonly<{
  eventType?: string
  timePrecision?: 'minute' | 'date'
}>): boolean {
  return event.timePrecision === 'date' && event.eventType === 'central-bank-activity'
}
