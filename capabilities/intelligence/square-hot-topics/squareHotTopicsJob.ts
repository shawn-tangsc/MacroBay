import type { JobRuntime } from '@platform/jobs'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'

import { squareHotTopicsPolicy } from '../contracts/squareHotTopics'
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
  intervalMs: squareHotTopicsPolicy.cadenceMs
})

/**
 * 调度 id 的后缀。**能力包只存后缀**：产品注册时拼 `${productId}.${后缀}`，
 * 拼出来逐字等于旧值（G2：能力层不点名产品 id）。
 */
export const SQUARE_HOT_TOPICS_JOB_SUFFIX = 'collectSquareHotTopics'

export type SquareHotTopicsJobDeps = Readonly<{
  jobRuntime: Pick<JobRuntime, 'setSchedule' | 'removeSchedule' | 'registerHandler'>
  collect: () => Promise<SquareHotTopicsRunResult>
  isEnabled: () => Promise<boolean>
  /** 注册表状态与失败原因的留痕口：没有它，下次还是只能靠猜（2026-12-06 事故）。 */
  log?: (entry: Readonly<{ level: 'info' | 'warn'; message: string; fields: Readonly<Record<string, unknown>> }>) => void
  /** 距上一次成功抓取已超过一个周期（或从没抓过）时，注册后立刻补一次，别让人干等 30 分钟。 */
  catchUpDue?: () => boolean
  /**
   * 抓到之后的热点线处理（批量分类 → 阈值 → 三段解读）。
   * 失败只留痕，**不把这一轮采集算失败**：榜单已经落库，处理可以下一轮重试。
   */
  process?: () => Promise<void>
}>

/** 这一轮抓到了什么：成功写行数与时刻，失败写码——补跑与调度两条路共用一句。 */
function outcomeMessage(result: SquareHotTopicsRunResult): string {
  return result.state === 'captured'
    ? `Square hot topics captured: ${result.itemCount} rows at ${result.capturedAt}.`
    : `Square hot topics not captured: ${result.reason}.`
}

export function createSquareHotTopicsJob(deps: SquareHotTopicsJobDeps) {
  const jobId = `${LEGACY_JOB_DEFINITION_NAMESPACE}.${SQUARE_HOT_TOPICS_JOB_SUFFIX}`

  /** 结局落痕（补跑这条没有 `context.log`，走 deps.log；字段给排查用）。 */
  const logOutcome = (level: 'info' | 'warn', result: SquareHotTopicsRunResult): void => {
    deps.log?.({
      level,
      message: outcomeMessage(result),
      fields: result.state === 'captured'
        ? { marker: 'mi.square-hot-topics.capture', state: 'captured', itemCount: result.itemCount, capturedAt: result.capturedAt }
        : {
          marker: 'mi.square-hot-topics.capture',
          state: 'failed',
          reason: result.reason,
          // 判据：同一族里卡在哪一步，以及页面开头写了什么（页面没有凭据）。
          ...(result.detail === undefined ? {} : { detail: result.detail }),
          ...(result.htmlExcerpt === undefined ? {} : { htmlExcerpt: result.htmlExcerpt })
        }
    })
  }

  /** 采集成功后的处理；失败写一行具名日志，不抛回采集（采集结果已经是事实）。 */
  async function processAfterCapture(result: SquareHotTopicsRunResult): Promise<void> {
    if (result.state !== 'captured' || deps.process === undefined) return
    try {
      await deps.process()
    } catch (error) {
      deps.log?.({
        level: 'warn',
        message: 'Square hot topics processing failed',
        fields: { marker: 'mi.square-hot-topics.process', state: 'failed', reason: error instanceof Error ? error.name : 'Error' }
      })
    }
  }

  return {
    /** 开关状态 → 注册表状态。两处都由它推，界面读 `listSchedules()`，不读开关（既有口径）。 */
    async sync(): Promise<void> {
      if (!await deps.isEnabled()) {
        deps.jobRuntime.removeSchedule?.(jobId)
        deps.log?.({ level: 'info', message: 'Square hot topics schedule', fields: { marker: 'mi.square-hot-topics.schedule', state: 'removed', reason: 'source-disabled' } })
        return
      }
      try {
        deps.jobRuntime.setSchedule({
          id: jobId,
          owner: 'capability',
          capabilityId: 'intelligence',
          handlerId: jobId,
          title: 'Collect Binance Square hot topics',
          // 平台只收 'user' | 'internal'（`assertAudience`）。它与其它采集作业同档：读者能在作业列表看到。
          audience: 'user',
          trigger: { kind: 'interval', intervalMs: squareHotTopicsJobPolicy.intervalMs, anchor: 'lastComplete' },
          payload: {}
        })
      } catch (error) {
        // 注册失败不再是静默：2026-12-06 那次 `audience` 写错被 `.catch(() => undefined)` 吞掉，
        // 表现成「任务一次都没跑过」而日志里一个字都没有。
        deps.log?.({
          level: 'warn',
          message: 'Square hot topics schedule failed',
          fields: {
            marker: 'mi.square-hot-topics.schedule',
            state: 'failed',
            reason: error instanceof Error ? error.message.slice(0, 200) : String(error)
          }
        })
        throw error
      }
      deps.log?.({ level: 'info', message: 'Square hot topics schedule', fields: { marker: 'mi.square-hot-topics.schedule', state: 'registered', intervalMs: squareHotTopicsJobPolicy.intervalMs } })
    },

    /**
     * 注册之后立刻补一次（没有历史或已过期时）：首跑不该让读者干等一个周期。
     *
     * **结局必须落痕**（2026-12-06 第二次事故）：上一版 `return deps.collect()` 把返回值直接丢掉，
     * 失败时一个字不留；补跑抛异常也没人记。所以这里与 handler 用同一句话，抛异常也写一行。
     */
    async catchUp(): Promise<SquareHotTopicsRunResult | undefined> {
      if (!await deps.isEnabled()) return undefined
      if (deps.catchUpDue?.() === false) return undefined
      try {
        const result = await deps.collect()
        logOutcome(result.state === 'captured' ? 'info' : 'warn', result)
        await processAfterCapture(result)
        return result
      } catch (error) {
        // 抛异常也要有字：名字带上，不把启动链拖死（这条采集不是读者在等的东西）。
        const name = error instanceof Error ? error.name : 'Error'
        deps.log?.({
          level: 'warn',
          message: `Square hot topics not captured: threw:${name}`,
          fields: { marker: 'mi.square-hot-topics.capture', state: 'failed', reason: `threw:${name}` }
        })
        return undefined
      }
    },

    start(): void {
      deps.jobRuntime.registerHandler(jobId, async (_payload, context) => {
        // 关掉之后不再花一次 10–20 秒的窗口。
        if (!await deps.isEnabled()) return
        try {
          const result = await deps.collect()
          await context.log({ level: result.state === 'captured' ? 'info' : 'warn', message: outcomeMessage(result) })
          logOutcome(result.state === 'captured' ? 'info' : 'warn', result)
          await processAfterCapture(result)
        } catch (error) {
          const name = error instanceof Error ? error.name : 'Error'
          await context.log({ level: 'warn', message: `Square hot topics not captured: threw:${name}` })
          deps.log?.({
            level: 'warn',
            message: `Square hot topics not captured: threw:${name}`,
            fields: { marker: 'mi.square-hot-topics.capture', state: 'failed', reason: `threw:${name}` }
          })
        }
      })
    }
  }
}
