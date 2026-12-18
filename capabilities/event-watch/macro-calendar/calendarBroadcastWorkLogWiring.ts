import type { DatabaseSync } from 'node:sqlite'

import { createCalendarBroadcastLog, type CalendarBroadcastLog } from './calendarBroadcastLog'
import { calendarBroadcastWorkLogContentOfRecordedRow } from './calendarBroadcastWorkLogContent'

/**
 * W5 的那一段装配：**播报落日历库之后补殿上那一行**，以及启动时的对账补记。
 * 从 `wiring/calendarReadings.ts` 抽出来只为一件事：两个写点必须能被同一批数据一起断言
 * （「同一批播报落库 + 投递成功 → 殿里恰好一行」）。留在 500 行的装配文件里，
 * 用例只能复刻一遍接线——复刻的接线和线上分叉，用例照样绿（今晚已经出过一次）。
 *
 * 两条写点（都是「事后补」，业务成功即成功，写失败只留具名日志、不回滚播报）：
 * 1. **实时那一跳**：`record()` 真的插进一行时叫 `onRecorded` → `broadcastSaved`；
 * 2. **启动对账**：日历库里有行、殿上缺的补一次。
 *
 * 对账的坑（2026-12-11 真库）：记录表的 `id` 是「**批 id + 提交状态**」（`…:1440:delivered`）。
 * 旧代码拿 `id` 当批 id 去补，于是同一批在殿上多出一行空 `{}`——一条正常 + 一条空动作。
 * 批身份只认 `row.batchId`（状态后缀之前那段），补记也就与实时那条落在同一个 `work_key` 上。
 */
/**
 * 产品侧 W5 写点的结构形状（E4）：事件监听台经注入调用产品已有的统一留痕写点，
 * 不新增记录表、不在这里重写版本/幂等/事务；产品绑定把它自己的 `WorkLogWritePoints` 传进来。
 */
export type CalendarBroadcastWorkLogWrites = Readonly<{
  broadcastSaved: (entry: Readonly<{
    batchId: string
    occurredAt: string
    failureCode?: string
    titleParams?: Readonly<Record<string, string | number>>
    payload?: Readonly<Record<string, unknown>>
  }>) => boolean
  backfillBusinessRows: (
    kind: 'broadcast',
    entries: readonly Readonly<{
      key: string
      occurredAt: string
      failureCode?: string
      content?: Readonly<{
        titleParams?: Readonly<Record<string, string | number>>
        payload?: Readonly<Record<string, unknown>>
      }>
    }>[],
    window?: Readonly<{ limit: number; scanned: number; oldestAt?: string | null }>
  ) => number
}>

export function wireCalendarBroadcastWorkLog(input: Readonly<{
  database: DatabaseSync
  workLogWrites: CalendarBroadcastWorkLogWrites
}>): Readonly<{
  log: CalendarBroadcastLog
  /** 启动对账：返回这次真补了几行（0 = 殿上不缺）。读失败会抛，由装配处兜。 */
  backfill: () => number
}> {
  const { workLogWrites } = input
  const log = createCalendarBroadcastLog(input.database, (row) => {
    const content = calendarBroadcastWorkLogContentOfRecordedRow(row) // 字段与拼法只在内容模块一处
    workLogWrites.broadcastSaved({
      batchId: row.batchId, occurredAt: row.submittedAt,
      ...(row.failureCode === undefined ? {} : { failureCode: row.failureCode }),
      titleParams: content.titleParams, payload: content.payload
    })
  })
  const backfill = (): number => {
    // 窗口是显式参数（50 条），扫到边界会留 MI_WORK_LOG_BACKFILL_WINDOW_REACHED。
    const recent = log.list()
    return workLogWrites.backfillBusinessRows('broadcast', recent.map((row) => {
      // 补记也要带内容：只补打卡的旧写法会再产出一行空 {}。
      const content = calendarBroadcastWorkLogContentOfRecordedRow(row)
      return {
        key: row.batchId, occurredAt: row.submittedAt,
        ...(row.failureCode === undefined ? {} : { failureCode: row.failureCode }),
        content: { titleParams: content.titleParams, payload: content.payload }
      }
    }), { limit: 50, scanned: recent.length, oldestAt: recent.at(-1)?.submittedAt ?? null })
  }
  return { log, backfill }
}
