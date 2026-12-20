import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  isOxCalendarTaskKey, OX_CALENDAR_TASK_IPC_METHODS, type OxCalendarTaskKey, type OxCalendarTaskRunResult
} from '../contracts/oxCalendarTaskIpc'
import { CALENDAR_PRODUCT_ID } from '../application/eventWatchIdentity'

/**
 * 丑牛四个任务的**手动测试入口**（用户 2026-12-15 06:1x；2026-12-20 从产品 `registerOxCalendarTaskIpc` 迁入）。
 *
 * 这一层只做三件事：认任务键、**同一条任务单飞**（连点不重复派发）、把每次结果记一行日志。
 * 真正跑活的四个函数由装配处给（`OxCalendarTaskRunners`），它们各自转发到任务现成的实现：
 * 播报 → `calendarEventReminder.runOnce`；事前补值 → 网上取证那一拍；
 * 事后取数 → 值回补扫描；解读 → 发布到点那条运行器。**这里不写第五套实现**。
 *
 * 日志是给「点了没反应」这类问题留现场的：task、结果、派出去几条/失败码一行一个，
 * 与殿上那颗按钮的回执同源（页面读的就是同一份返回值）。
 */
export type OxCalendarTaskRunners = Readonly<Record<OxCalendarTaskKey, () => Promise<number>>>

export function registerOxCalendarTaskIpc(
  register: ProductIpcRegistrar,
  runners: OxCalendarTaskRunners,
  log?: (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void
): void {
  /** 同一条任务单飞：上一拍没回来之前再点，回 `already-running`，不派第二趟。 */
  const inFlight = new Set<OxCalendarTaskKey>()
  register(CALENDAR_PRODUCT_ID, OX_CALENDAR_TASK_IPC_METHODS.runNow, async (payload): Promise<OxCalendarTaskRunResult> => {
    const task = (payload as { task?: unknown } | null | undefined)?.task
    if (!isOxCalendarTaskKey(task)) {
      // 形状不对是调用方的问题：不猜成某一档（猜错会跑一条读者没点的任务）。
      return { state: 'failed', task: 'broadcast', failureCode: 'invalid-ox-calendar-task' }
    }
    if (inFlight.has(task)) {
      log?.('info', 'MI_OX_CALENDAR_TASK_NOW', { task, state: 'skipped', reasonCode: 'already-running' })
      return { state: 'skipped', task, reasonCode: 'already-running' }
    }
    inFlight.add(task)
    try {
      const dispatched = await runners[task]()
      log?.('info', 'MI_OX_CALENDAR_TASK_NOW', { task, state: 'completed', dispatched })
      return { state: 'completed', task, dispatched }
    } catch (error) {
      // 失败码原样透出：任务自己的码（`web-backfill-*`、`dsh-runtime-unavailable`…）比「失败」两个字有用。
      const failureCode = error instanceof Error && error.message.trim() !== '' ? error.message : 'task-threw'
      log?.('warn', 'MI_OX_CALENDAR_TASK_NOW', { task, state: 'failed', failureCode })
      return { state: 'failed', task, failureCode }
    } finally {
      inFlight.delete(task)
    }
  })
}
