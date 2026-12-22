import type { DatabaseSync } from 'node:sqlite'

/** 产品侧 W8 写点的结构形状（E4）：注入产品已有的统一留痕写点，不新增第二套记录。 */
export type CalendarInterpretationHallWrites = Readonly<{
  interpretationRecorded: (entry: Readonly<{
    eventKey: string
    dataKey: string
    occurredAt: string
    object?: string
  }>) => boolean
}>

/**
 * **殿里缺的解读行，从解读表补回来**（用户 2026-12-11）。
 *
 * 为什么要有它、而不是一次手工补 5 行：殿读的是分析库、解读行在日历库，
 * 任何一次「写入路换了库/换了键」都会让两边悄悄错开——只有一条**能从现状重算**的补写
 * 才是可复核的。判据是幂等：跑第二次 0 条新增。
 *
 * 只认 `ready`：失败行不是「解读动作完成」，殿上不该出现一行假装干完了。
 * 事件键用**表里现在的值**（迁移后可能是 UUID，也可能是无法归属而保留的旧键）。
 */
export function backfillInterpretationHallRows(deps: Readonly<{
  /** 读解读行的库（日历库）。 */
  read: DatabaseSync
  /** 殿的写点（分析库）——不许按读库建，那是「写一处、读另一处」。 */
  write: CalendarInterpretationHallWrites
}>): Readonly<{ ready: number; written: number }> {
  const rows = deps.read.prepare(
    `select event_key, data_key, generated_at from mi_macro_calendar_event_interpretation
      where state = 'ready' and text is not null order by generated_at`
  ).all() as Array<{ event_key: string; data_key: string; generated_at: string }>
  let written = 0
  for (const row of rows) {
    if (deps.write.interpretationRecorded({
      eventKey: row.event_key, dataKey: row.data_key, occurredAt: row.generated_at
    })) written += 1
  }
  return Object.freeze({ ready: rows.length, written })
}
