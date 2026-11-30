import type { UseMarketAnalysisTimelineResult } from './useMarketAnalysisTimeline'

/**
 * 「现在有没有一次分析在跑」——**一处定义**（用户 2026-11-18 的教训：两处各判一次，就会
 * 出现「按钮亮着、点下去被单飞拦」）。
 *
 * 为什么不能只看 `requestState`：自动跑起来、或别处触发的运行，这个窗口的 `requestState` 是
 * `idle`，但时间轴条目里已经有 `running`。所以禁用状态读的是**条目**里的运行态。
 */
export function analysisRunInFlight(timeline: Pick<UseMarketAnalysisTimelineResult, 'state' | 'requestState'>): boolean {
  const runInFlight = timeline.state.entries.some((entry) => entry.status === 'running')
  // `preparing` 也是「已经在跑」：冻结排上了、还没结束，按钮不该再让人点一次。
  return timeline.requestState === 'loading' || timeline.requestState === 'queued' || timeline.requestState === 'preparing' || runInFlight
}
