import type { DatabaseSync } from 'node:sqlite'

import { recordCalendarUnmapped } from './marketCalendarStandardTable'

/**
 * **把「同一概念只留一个码」挡下的观测停靠进「未入标准表」**（用户 / Chief 2026-12-07）。
 *
 * 为什么单独一个模块：它是这条判据的**后果**（观测不消失），而判据本身在
 * `marketCalendarSameConceptCodes`。放在回填里会把那个文件推过 500 行；放在判据文件里
 * 又会让一个纯数据表带上数据库写入。
 *
 * 记的内容必须够读者核对那个数：名字、发布日/时刻、源内指标 id、三个值与它对应的标准码。
 * 只记一个码的话，读者在「未入标准表」里看到的是一行没有值的码——等于把「有数据」画成「没有」。
 *
 * 幂等：同一个源内身份（provider + source_key）同一原因只记一行，重复回放不新增。
 */
export function parkSupersededSameConceptObservation(
  database: DatabaseSync,
  input: Readonly<{
    providerId: string
    sourceKey: string
    observedAt: string
    /** 不再进标准表的那一支（未季调身份）。 */
    metricKey: string
    /** 它对应的标准码：读者据此知道哪个数才是日历主体那一格。 */
    supersededBy: string
    name: string
    scheduledDate: string
    scheduledAt?: string
    indicatorId?: string
    values: Readonly<{ actual?: string; previous?: string; consensus?: string }>
  }>
): void {
  const reason = 'no-standard-row' as const
  const existing = database.prepare(`select 1 from mi_calendar_unmapped
    where provider_id = ? and source_key = ? and reason = ? limit 1`)
    .get(input.providerId, input.sourceKey, reason)
  if (existing !== undefined) return
  recordCalendarUnmapped(database, {
    providerId: input.providerId,
    sourceKey: input.sourceKey,
    detectedAt: input.observedAt,
    reason,
    rawJson: JSON.stringify({
      name: input.name, metricKey: input.metricKey, supersededBy: input.supersededBy,
      scheduledDate: input.scheduledDate,
      ...(input.scheduledAt === undefined ? {} : { scheduledAt: input.scheduledAt }),
      ...(input.indicatorId === undefined ? {} : { indicatorId: input.indicatorId }),
      values: {
        ...(input.values.previous === undefined ? {} : { previous: input.values.previous }),
        ...(input.values.consensus === undefined ? {} : { consensus: input.values.consensus }),
        ...(input.values.actual === undefined ? {} : { actual: input.values.actual })
      }
    })
  })
}
