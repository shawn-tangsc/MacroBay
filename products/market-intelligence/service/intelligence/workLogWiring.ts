import { emitProductIpcEvent } from '@platform/desktop/ipc/productIpcEventBridge'
import { emitAgentHallActivity, emitAgentHallAppended } from '@platform/agent-hall/runtime/events'

import { INTELLIGENCE_PRODUCT_ID } from './intelligenceModuleContracts'
import { INTELLIGENCE_WORK_LOG_ACTIVITY_EVENT, INTELLIGENCE_WORK_LOG_APPENDED_EVENT } from '../../contracts/intelligenceWorkLogEvent'
import { createWorkLogActivity, registerWorkLogActivity } from './store/workLogActivity'
import { registerWorkLogAppendedEmitter } from './store/workLogStore'
import type { AnalysisRun } from '../../contracts/marketAnalysisContracts'

/**
 * 殿的两处实时接线（2026-12-09 从 `intelligenceModuleRuntimes` 搬出来，语义不变）。
 *
 * 搬出来的理由只有一个：装配文件贴着 500 行上限；这一块自成一体（都只发 IPC 事件）。
 */
export function registerIntelligenceWorkLogWiring(input: Readonly<{
  getRun: (runId: string) => Pick<AnalysisRun, 'status'> | undefined
}>): void {
  // 殿的实时叫醒（§7.1）：写者提交之后只发 `{ maxSeq }`，行内容由读口拉。
  registerWorkLogAppendedEmitter((payload) => {
    // B1：平台事件先发（壳订阅它）；旧产品事件暂留到 B2 删（产品旧 feed 还在用）。
    emitAgentHallAppended(payload)
    emitProductIpcEvent(INTELLIGENCE_PRODUCT_ID, INTELLIGENCE_WORK_LOG_APPENDED_EVENT, payload)
  })
  // 殿的活动内存：进程内一份。库赢判据只认运行行的终态，事件只带 revision。
  registerWorkLogActivity(createWorkLogActivity({
    runStateOf: (workKey) => {
      const run = workKey.startsWith('run:') ? input.getRun(workKey.slice(4)) : undefined
      if (run === undefined) return 'unknown'
      return ['succeeded', 'failed', 'cancelled', 'invalid-output', 'stale', 'superseded'].includes(run.status) ? 'terminal' : 'active'
    },
    emit: (payload) => {
      emitAgentHallActivity(payload)
      emitProductIpcEvent(INTELLIGENCE_PRODUCT_ID, INTELLIGENCE_WORK_LOG_ACTIVITY_EVENT, payload)
    }
  }))
}
