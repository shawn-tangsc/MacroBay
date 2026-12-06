import type { JobRuntime } from '@platform/jobs'

import { squareHotTopicsPolicy } from '../../../contracts/squareHotTopics'
import type { SquareHotTopicsRunResult } from './squareHotTopicsCollector'

/**
 * 30 分钟抓一次（用户 2026-12-06 定）。
 *
 * 走 `@platform/jobs`，不自建定时器（AGENTS.md 硬规矩）：启用时 `setSchedule` 自己这一条，
 * 停用时 `removeSchedule`——全禁用之后 `jobRuntime.listSchedules()` 里**不留**本产品的定义。
 *
 * handler 里**先复查启用状态再抓**：调度注册与开关之间可能隔着一个读者操作，
 * 抢在开关关掉之后还去开一次窗口，就是「关了还跑」。
 */
/** 这条采集跟随的开关：币安广场新闻源（同站点、同一条采集意图，不新增第二个开关）。 */
export const SQUARE_HOT_TOPICS_SOURCE_ID = 'binance-square-news'

export const squareHotTopicsJobPolicy = Object.freeze({
  jobId: 'market-intelligence.collectSquareHotTopics',
  productId: 'market-intelligence',
  intervalMs: squareHotTopicsPolicy.cadenceMs
})

export type SquareHotTopicsJobDeps = Readonly<{
  jobRuntime: Pick<JobRuntime, 'setSchedule' | 'removeSchedule' | 'registerHandler'>
  collect: () => Promise<SquareHotTopicsRunResult>
  isEnabled: () => Promise<boolean>
}>

export function createSquareHotTopicsJob(deps: SquareHotTopicsJobDeps) {
  return {
    /** 开关状态 → 注册表状态。两处都由它推，界面读 `listSchedules()`，不读开关（既有口径）。 */
    async sync(): Promise<void> {
      if (!await deps.isEnabled()) {
        deps.jobRuntime.removeSchedule?.(squareHotTopicsJobPolicy.jobId)
        return
      }
      deps.jobRuntime.setSchedule({
        id: squareHotTopicsJobPolicy.jobId,
        owner: 'product',
        productId: squareHotTopicsJobPolicy.productId,
        handlerId: squareHotTopicsJobPolicy.jobId,
        title: 'Collect Binance Square hot topics',
        audience: 'system',
        trigger: { kind: 'interval', intervalMs: squareHotTopicsJobPolicy.intervalMs, anchor: 'lastComplete' },
        payload: {}
      } as never)
    },

    start(): void {
      deps.jobRuntime.registerHandler(squareHotTopicsJobPolicy.jobId, async (_payload, context) => {
        // 关掉之后不再花一次 10–20 秒的窗口。
        if (!await deps.isEnabled()) return
        const result = await deps.collect()
        await context.log({
          level: result.state === 'captured' ? 'info' : 'warn',
          // 失败一定带码：这条日志是排查「为什么没更新」的唯一线索。
          message: result.state === 'captured'
            ? `Square hot topics captured: ${result.itemCount} rows at ${result.capturedAt}.`
            : `Square hot topics not captured: ${result.reason}.`
        })
      })
    }
  }
}
