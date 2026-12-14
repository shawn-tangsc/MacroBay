import type { OxCalendarTaskKey, OxCalendarTaskRunResult } from '../../../contracts/oxCalendarTaskIpc'
import { OX_CALENDAR_TASK_IPC_METHODS } from '../../../contracts/oxCalendarTaskIpc'
import type { ProductsInvoke } from './workLogClient'

/**
 * 丑牛四个任务的手动测试按钮 → 主进程（用户 2026-12-15 06:1x）。
 *
 * 渲染层只发一个任务键，不自己跑活、也不猜结果：派了几条 / 为什么没派 / 失败码全部由主进程那一次
 * 的真实返回决定（页面上的回执与 `MI_OX_CALENDAR_TASK_NOW` 日志同源）。
 *
 * 形状不对就抛：把「拿不到」当成「跑完了 0 条」会让按钮显示成一次成功的空跑。
 */
export function createOxCalendarTaskClient(
  invoke: ProductsInvoke = (productId, method, payload) =>
    window.platform!.products.invoke(productId, method, payload)
): Readonly<{ run: (task: OxCalendarTaskKey) => Promise<OxCalendarTaskRunResult> }> {
  return Object.freeze({
    async run(task: OxCalendarTaskKey) {
      const raw = await invoke('market-intelligence', OX_CALENDAR_TASK_IPC_METHODS.runNow, { task })
      const result = raw as OxCalendarTaskRunResult | null
      if (result === null || typeof result !== 'object' || typeof result.state !== 'string') {
        throw new Error('ox-calendar-task-unavailable')
      }
      return result
    }
  })
}
