import type { ScheduledJobDefinition } from '@platform/jobs/contracts/jobTypes'

import { MARKET_OPEN_VERDICT_WATCH_JOB } from './jobIds'

/**
 * 酉鸡失效监听 + 盘中异动规则检测作业（2026-12-26）：1 分钟一拍、0 次模型调用。
 *
 * 能力在自己的装配入口注册 handler 并排期（同 event-trade 做法）；manifest 只声明作业 id。
 * 是否命中、窗口与重试全部由作业内部状态决定，不占 08:00 自动档预算。
 */
export const MARKET_OPEN_VERDICT_WATCH_INTERVAL_MS = 60_000

export function marketOpenVerdictWatchJobDefinition(): ScheduledJobDefinition {
  return {
    id: MARKET_OPEN_VERDICT_WATCH_JOB,
    owner: 'capability',
    capabilityId: 'market-open',
    handlerId: MARKET_OPEN_VERDICT_WATCH_JOB,
    title: { 'zh-CN': '酉鸡 · 失效与盘中异动监听', 'en-US': 'Rooster · Invalidation and intraday watch' },
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: MARKET_OPEN_VERDICT_WATCH_INTERVAL_MS, anchor: 'lastComplete' },
    payload: {}
  }
}
