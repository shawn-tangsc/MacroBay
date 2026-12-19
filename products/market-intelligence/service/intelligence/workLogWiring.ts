import { emitAgentHallActivity, emitAgentHallAppended } from '@platform/agent-hall/runtime/events'

import { createWorkLogActivity, registerWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { analysisRunStallPolicy } from './analysis/analysisRunStaleness'
import { registerWorkLogAppendedEmitter } from './store/workLogStore'
import type { AnalysisRun } from '@capabilities/briefing/browser'

/**
 * 殿的两处实时接线（2026-12-09 从 `intelligenceModuleRuntimes` 搬出来，语义不变）。
 *
 * 搬出来的理由只有一个：装配文件贴着 500 行上限；这一块自成一体（都只发 IPC 事件）。
 *
 * 归属（P3，2026-12-20 定）：留产品装配面。判据：只把产品运行状态读口接到平台
 * 事件与活动内存，不写 SQL、不建表；平台负责事件/活动实现。
 */
export function registerIntelligenceWorkLogWiring(input: Readonly<{
  getRun: (runId: string) => Pick<AnalysisRun, 'status'> | undefined
}>): void {
  // 殿的实时叫醒（§7.1）：写者提交之后只发 `{ maxSeq }`，行内容由读口拉。
  // 平台事件：壳与产品渲染层都订阅它（旧产品事件已随 B2 删）。
  registerWorkLogAppendedEmitter((payload) => { emitAgentHallAppended(payload) })
  // 殿的活动内存：进程内一份。库赢判据只认运行行的终态，事件只带 revision。
  registerWorkLogActivity(createWorkLogActivity({
    stalledAfterMs: analysisRunStallPolicy.stalledAfterMs,
    runStateOf: (workKey) => {
      const run = workKey.startsWith('run:') ? input.getRun(workKey.slice(4)) : undefined
      if (run === undefined) return 'unknown'
      return ['succeeded', 'failed', 'cancelled', 'invalid-output', 'stale', 'superseded', 'skipped'].includes(run.status) ? 'terminal' : 'active'
    },
    emit: (payload) => { emitAgentHallActivity(payload) }
  }))
}
