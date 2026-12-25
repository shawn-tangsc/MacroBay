import type { JobRuntime } from '@platform/jobs'

import { MARKET_KLINE_COLLECT_JOB_ID } from '../contracts/jobIds'
import type { MarketKlineCollector } from './klineCollector'

export { MARKET_KLINE_COLLECT_JOB_ID } from '../contracts/jobIds'

/**
 * 行情 K 线采集作业（每分钟一次；handler 自己按 UTC 收盘边界决定哪一档该取）。
 * 排期由源开关经 `sourceOwnedJobSchedules` 增删；启动 manual tick 只看一次，源关掉时 handler
 * 自己先查 profile，花不出请求。
 */
export const marketKlineCollectPolicy = Object.freeze({
  intervalMs: 60_000,
  title: 'Collect market k-line candles'
} as const)

export function marketKlineJobDefinitions(): readonly Readonly<Record<string, unknown>>[] {
  const definition = {
    id: MARKET_KLINE_COLLECT_JOB_ID,
    owner: 'capability' as const,
    capabilityId: 'market-watch',
    handlerId: MARKET_KLINE_COLLECT_JOB_ID,
    title: marketKlineCollectPolicy.title,
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: marketKlineCollectPolicy.intervalMs, anchor: 'lastComplete' as const },
    payload: {}
  }
  return [
    definition,
    { ...definition, id: `${MARKET_KLINE_COLLECT_JOB_ID}:startup`, trigger: { kind: 'manual' as const }, payload: { startup: true } }
  ]
}

export function registerMarketKlineCollectJob(
  jobRuntime: JobRuntime,
  deps: Readonly<{
    collector: Pick<MarketKlineCollector, 'run'>
    log?: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, unknown>>) => void
  }>
): void {
  jobRuntime.registerHandler(MARKET_KLINE_COLLECT_JOB_ID, async () => {
    try {
      await deps.collector.run()
    } catch (error) {
      deps.log?.('warn', 'MI_MARKET_KLINE_COLLECT_THREW', {
        error: error instanceof Error ? error.message : String(error)
      })
    }
  })
  const startup = marketKlineJobDefinitions()[1]
  if (startup !== undefined) void jobRuntime.enqueueDefinition(startup as never).catch(() => undefined)
}
