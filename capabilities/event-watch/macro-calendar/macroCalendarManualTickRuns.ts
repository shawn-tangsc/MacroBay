import type { DatabaseSync } from 'node:sqlite'

import { backfillExpiredReleaseValues } from './marketCalendarReleaseValueBackfill'
import type { WebEvidenceRunOutcome } from './macroCalendarWebEvidenceTicks'

/**
 * 两条「一拍」的手动入口（用户 2026-12-15：殿上「立即分析」下拉里丑牛四个任务的测试按钮）。
 *
 * 为什么单独一个文件：`macroCalendarScheduleJobRuntime.ts` 已贴着 500 行，而这四条按钮多出来的
 * 只是「把现成的那一拍再从手动这条路喊一次」。抽出来而不是让它涨到 521 行——同一个提交里既加功能
 * 又长文件，是仓库明令不许的那种。
 *
 * **这里不实现任何新逻辑**：值回补扫描原样从运行时搬过来（同一个预算、同一个次数上限），
 * 手动与自动唯一差别是**谁在什么时候喊那一拍**；网上取证那一拍连函数都不在这里，只转发。
 */
export type ReleaseValueBackfillReport = Awaited<ReturnType<typeof backfillExpiredReleaseValues>>

/** 补值扫描的预算与次数上限（策略常量在运行时那一处定义，这里只收下来）。 */
export type ReleaseValueBackfillPolicy = Readonly<{ maximumReads: number; budgetMs: number }>

/**
 * 发布后补值扫描：**同 handler 末尾、失败只 warn、限次数 + 整体时间预算**。
 *
 * 三条都不许松：
 * 1. 作业成败仍由采集那部分决定——这里任何错都只 `warn` 一行，不向外抛；
 * 2. 预算用完时**抛错中止**，不返回 `undefined`——返回 undefined 会被扫描判成
 *    「这一期没值」，把行写成 `missing` 终态，等于用预算耗尽伪造「来源没给」；
 * 3. 次数上限交给扫描自己的 `maximumReads`（20 次），剩下的留给下一轮。
 */
export async function runReleaseValueBackfill(
  deps: Readonly<{ database: DatabaseSync; readActual: (metricKey: string, periodKey: string) => Promise<string | undefined> }>,
  signal: AbortSignal,
  policy: ReleaseValueBackfillPolicy,
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
): Promise<ReleaseValueBackfillReport | undefined> {
  try {
    if (signal.aborted) {
      log?.('warn', 'macro-calendar.release-value-backfill-skipped', { reason: 'job-aborted' })
      return undefined
    }
    const deadlineMs = Date.now() + policy.budgetMs
    const report = await backfillExpiredReleaseValues(deps.database, {
      today: new Date().toISOString().slice(0, 10),
      nowMs: Date.now(),
      maximumReads: policy.maximumReads,
      readActual: async (metricKey, periodKey) => {
        if (Date.now() > deadlineMs) throw new Error('backfill-time-budget-exceeded')
        return deps.readActual(metricKey, periodKey)
      }
    })
    log?.('info', 'macro-calendar.release-value-backfill', { ...report })
    // 手动那一颗按钮要回执「扫了几条、补了几条」：同一份报告原样交出去（不另算一遍）。
    return report
  } catch (error) {
    // 预算耗尽或来源异常：这一轮没补到的行原样留着，下一轮再来（不写终态）。
    log?.('warn', 'macro-calendar.release-value-backfill-failed', {
      message: error instanceof Error ? error.message : 'unknown'
    })
    return undefined
  }
}

export type CalendarManualTickRuns = Readonly<{
  /** 手动跑一拍网上取证（共识/时刻/官网）：与 10 分钟那一拍同一个函数。 */
  runWebEvidenceNow: () => Promise<WebEvidenceRunOutcome>
  /** 手动跑一次发布后值回补：与采集作业末尾那一跳同一个函数。 */
  runReleaseValueBackfillNow: () => Promise<ReleaseValueBackfillReport | undefined>
}>

export function createCalendarManualTickRuns(deps: Readonly<{
  /** 运行时关掉之后不再造新的一轮（与作业同一个开关）。 */
  isDisposed: () => boolean
  webEvidence: Readonly<{ run: (signal: AbortSignal) => Promise<WebEvidenceRunOutcome> }>
  releaseValues?: Readonly<{ database: DatabaseSync; readActual: (metricKey: string, periodKey: string) => Promise<string | undefined> }>
  policy: ReleaseValueBackfillPolicy
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): CalendarManualTickRuns {
  return Object.freeze({
    async runWebEvidenceNow() {
      if (deps.isDisposed()) return { enqueued: 0, expired: 0, dispatched: 0 }
      return await deps.webEvidence.run(new AbortController().signal)
    },
    async runReleaseValueBackfillNow() {
      // 没接取数口（测试/无标准表）→ undefined：回执按「没有可派」说，不伪造成一次空扫。
      if (deps.isDisposed() || deps.releaseValues === undefined) return undefined
      return await runReleaseValueBackfill(deps.releaseValues, new AbortController().signal, deps.policy, deps.log)
    }
  })
}
