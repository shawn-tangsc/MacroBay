import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'
import { MARKET_WATCH_PRODUCT_ID } from '../macro-market/marketWatchIdentity'
import { MARKET_STATE_WEEKLY_REASON_CODE } from '../analysis/marketStateTriggerKeys'
import { MARKET_STATE_WEEKLY_JOB_ID } from '../contracts/jobIds'

/**
 * 周档作业（用户 2026-12-13 拍板：周一 08:00、读者时区；方案 184 §1.1）。
 *
 * 三条边界：
 * 1. **不建自建定时器**：走已有 job runtime 的 cron，`0 8 * * 1` + 读者时区；模块关闭就
 *    `removeSchedule`，改时区重新 `setSchedule`——「关掉」必须是**没有定义**，不是 handler 里早退。
 * 2. **不假定 7 天窗口**：事实层现在只有 15m/2h/8h/24h/3d，题面写「过去三天」（AI分析 的周档题面已按此）；
 *    这个作业只负责「按时把那一次分析跑起来」，不碰窗口口径。
 * 3. **必须带 `moduleId: 'market-state'`**：`dshAnalysisRoleForTrigger` 只认精确键，
 *    `market-state.weekly.<周>` 不是它的精确键，不带 moduleId 会回落到产品侧作者、写不出正文
 *    （`text-invoker-missing`）。用例里有反向红证钉这一条。
 */
export { MARKET_STATE_WEEKLY_JOB_ID } from '../contracts/jobIds'

export const marketStateWeeklyPolicy = Object.freeze({
  jobId: MARKET_STATE_WEEKLY_JOB_ID,
  definitionId: `${MARKET_WATCH_PRODUCT_ID}.marketStateWeekly`,
  productId: MARKET_WATCH_PRODUCT_ID,
  /** 周一 08:00（读者时区）：周五收盘与周末宏观都已落定，期货已开盘。 */
  cronExpression: '0 8 * * 1',
  title: '市场状态 · 周档',
  /** 与需求稿一致：档名/正文由题面给，这里只声明「这次为什么跑」。 */
  reasonCode: MARKET_STATE_WEEKLY_REASON_CODE,
  moduleId: 'market-state' as const
})

export type MarketStateWeeklyRequest = Readonly<{
  triggerKey: string
  reasonCode: typeof marketStateWeeklyPolicy.reasonCode
  moduleId: typeof marketStateWeeklyPolicy.moduleId
  requestedAt: string
}>

/** 周档触发键：`market-state.weekly.<ISO 周>`；只是这次运行的标识，不是信号键。 */
export function marketStateWeeklyTriggerKey(at: Date): string {
  const year = at.getUTCFullYear()
  const week = isoWeek(at)
  return `market-state.weekly.${year}-W${String(week).padStart(2, '0')}`
}

function isoWeek(at: Date): number {
  const date = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)
}

/** 作业定义：一个定义，一个 handler。 */
export function marketStateWeeklyDefinition(input: Readonly<{ timeZone: string }>): ScheduledJobDefinition<Record<string, never>> {
  return {
    id: marketStateWeeklyPolicy.definitionId,
    owner: 'product',
    productId: marketStateWeeklyPolicy.productId,
    handlerId: marketStateWeeklyPolicy.jobId,
    title: marketStateWeeklyPolicy.title,
    audience: 'user',
    trigger: { kind: 'cron', expression: marketStateWeeklyPolicy.cronExpression, timezone: input.timeZone },
    payload: {}
  }
}

/**
 * 装配：注册 handler + 按启用态增删定义。
 *
 * `enqueue` 是唯一出口——走现有分析链（周档题面由 AI分析 配，本作业不认得它）。
 */
export function registerMarketStateWeeklyJob(jobRuntime: JobRuntime, deps: Readonly<{
  enqueue: (request: MarketStateWeeklyRequest) => Promise<void> | void
  timeZone: () => string
  now?: () => Date
  log?: (line: Readonly<{ level: 'info' | 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
}>): Readonly<{ apply: (enabled: boolean) => void }> {
  jobRuntime.registerHandler(marketStateWeeklyPolicy.jobId, async () => {
    const at = deps.now?.() ?? new Date()
    try {
      await deps.enqueue({
        triggerKey: marketStateWeeklyTriggerKey(at),
        reasonCode: marketStateWeeklyPolicy.reasonCode,
        moduleId: marketStateWeeklyPolicy.moduleId,
        requestedAt: at.toISOString()
      })
    } catch (error) {
      // 失败留痕：跑了没跑成，事后要能从日志里看出来（不静默）。
      deps.log?.({ level: 'warn', message: 'market-state: weekly enqueue failed', metadata: {
        triggerKey: marketStateWeeklyTriggerKey(at), error: error instanceof Error ? error.message : String(error) } })
    }
  })
  return {
    apply(enabled: boolean): void {
      if (enabled) jobRuntime.setSchedule(marketStateWeeklyDefinition({ timeZone: deps.timeZone() }))
      else jobRuntime.removeSchedule(marketStateWeeklyPolicy.definitionId)
    }
  }
}
