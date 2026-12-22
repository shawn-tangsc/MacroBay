import type { JobRuntime } from '@platform/jobs'

import {
  createWeeklyRegimeStarter,
  type WeeklyRegimeDeps,
  type WeeklyRegimeOutcome,
  type WeeklyRegimeRequest
} from '../analysis/marketStateWeeklyRegimeTrigger'
import { decideWeeklyCatchUp } from '../analysis/weeklyRegimeCatchUp'
import { registerMarketStateWeeklyJob } from './marketStateWeeklyRegimeJob'

/**
 * 周档的启动补跑编排（从 `service/wiring/crossAsset.ts` 的领域段迁入）。
 *
 * 周一 08:00 那一刻程序不在，这一周不该凭空少一份判断：同一个键、同一个 moduleId、同一个
 * 原因码，走已有的那一跳，不新开分析路径；同一周靠键去重。规则与判据在
 * `analysis/weeklyRegimeCatchUp.ts`，这里只负责把作业、启动器与日志接起来。
 */
export type MarketStateWeeklyRegimeLog = (
  level: 'info' | 'warn' | 'error',
  event: string,
  fields?: Readonly<Record<string, unknown>>
) => void

export type MarketStateWeeklyCatchUpDeps = Readonly<{
  now: Date
  timeZone: string
  startWeeklyRegime: (request: WeeklyRegimeRequest) => Promise<WeeklyRegimeOutcome>
  /** 这一周的键是不是已经有运行（仓库里查，不看内存）。 */
  hasRunThisWeek: (triggerKey: string) => boolean
  requestedAt?: string
  log?: MarketStateWeeklyRegimeLog
}>

export type MarketStateWeeklyCatchUpResult =
  | Readonly<{ action: 'skip'; reason: string; triggerKey?: string }>
  | Readonly<{ action: 'enqueue'; outcome: WeeklyRegimeOutcome; triggerKey: string; weekDueAt: string }>
  | Readonly<{ action: 'failed'; error: string }>

/** 启动补跑一跳；失败只留痕，不向装配根抛出。 */
export async function runMarketStateWeeklyCatchUp(
  deps: MarketStateWeeklyCatchUpDeps
): Promise<MarketStateWeeklyCatchUpResult> {
  try {
    const decision = decideWeeklyCatchUp({
      now: deps.now,
      timeZone: deps.timeZone,
      hasRunThisWeek: deps.hasRunThisWeek
    })
    if (decision.action !== 'enqueue') {
      deps.log?.('info', 'MI_MARKET_STATE_WEEKLY_CATCH_UP', {
        action: 'skip',
        reason: decision.reason,
        triggerKey: decision.triggerKey
      })
      return decision.triggerKey === undefined
        ? { action: 'skip', reason: decision.reason }
        : { action: 'skip', reason: decision.reason, triggerKey: decision.triggerKey }
    }
    const outcome = await deps.startWeeklyRegime({
      triggerKey: decision.triggerKey,
      moduleId: 'market-state',
      reasonCode: 'market-state-weekly',
      requestedAt: deps.requestedAt ?? deps.now.toISOString()
    })
    deps.log?.('info', 'MI_MARKET_STATE_WEEKLY_CATCH_UP', {
      action: 'enqueue',
      outcome,
      triggerKey: decision.triggerKey,
      weekDueAt: decision.weekDueAt,
      reason: decision.reason
    })
    return { action: 'enqueue', outcome, triggerKey: decision.triggerKey, weekDueAt: decision.weekDueAt }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    deps.log?.('warn', 'MI_MARKET_STATE_WEEKLY_CATCH_UP', { action: 'failed', error: message })
    return { action: 'failed', error: message }
  }
}

export type MarketStateWeeklyRegimeRuntimeDeps = Readonly<{
  jobRuntime: JobRuntime
  repository: WeeklyRegimeDeps['repository']
  requestGroupCorrection: WeeklyRegimeDeps['requestGroupCorrection']
  /** 读者的显示时区（周档 cron 用它）；缺省按宿主时区。 */
  readerTimeZone?: () => string
  now?: () => Date
  log?: MarketStateWeeklyRegimeLog
}>

/**
 * 周档作业与启动补跑的装配：一个 handler 注册一次、`apply(true)` 挂上排期（关掉就
 * `removeSchedule`），并异步跑一次启动补跑。领域段都在能力包里，组合根只传端口。
 */
export function startMarketStateWeeklyRegime(deps: MarketStateWeeklyRegimeRuntimeDeps): void {
  const now = deps.now ?? (() => new Date())
  const startWeeklyRegime = createWeeklyRegimeStarter({
    log: (event, fields) => deps.log?.('info', event, { ...(fields ?? {}) }),
    repository: deps.repository,
    requestGroupCorrection: deps.requestGroupCorrection,
    now: () => now().toISOString()
  })
  const readTimeZone = () => deps.readerTimeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const weeklyRegimeJob = registerMarketStateWeeklyJob(deps.jobRuntime, {
    enqueue: async request => {
      const outcome = await startWeeklyRegime(request)
      // 结果留痕：queued / not-due / invalid-trigger-key 三种都要能事后查到（静默跳过最难查）。
      deps.log?.('info', 'MI_MARKET_STATE_WEEKLY', { triggerKey: request.triggerKey, outcome })
    },
    timeZone: readTimeZone,
    now,
    log: line => deps.log?.(line.level, 'MI_MARKET_STATE_WEEKLY', { message: line.message, ...(line.metadata ?? {}) })
  })
  weeklyRegimeJob.apply(true)
  const at = now()
  // 等平台登记分析仓之后再补跑（configure 期 repository 是延迟代理，立刻读会取不到）。
  void Promise.resolve().then(() => runMarketStateWeeklyCatchUp({
    now: at,
    timeZone: readTimeZone(),
    startWeeklyRegime,
    hasRunThisWeek: triggerKey => deps.repository.listRuns().some(run => run.triggerKey === triggerKey),
    requestedAt: at.toISOString(),
    ...(deps.log === undefined ? {} : { log: deps.log })
  }))
}
