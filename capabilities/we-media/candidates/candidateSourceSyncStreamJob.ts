/**
 * §9.18 候选来源同步 job 的流水包装：调用原作业，并在其批次汇总日志处补一行 routine 流水。
 * 不改原作业本体（它由别线在制）；0 新增且 0 更新不写，避免每 5 分钟空刷。
 */
import type { JobContext } from '@platform/jobs'

import { runCandidateSourceSyncJob } from './candidateSourceSyncJob'
import { SNAKE_STREAM_ACTOR, appendWeMediaStreamLine } from './streamLines'

export async function handleCandidateSourceSyncStreamJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateSourceSyncJob({
    log: async (entry) => {
      await context.log(entry)
      if (entry.message !== 'candidate source: sync run finished') return
      const metadata = entry.metadata as Readonly<Record<string, unknown>> | undefined
      const added = typeof metadata?.added === 'number' ? metadata.added : 0
      const enriched = typeof metadata?.enriched === 'number' ? metadata.enriched : 0
      if (added === 0 && enriched === 0) return
      appendWeMediaStreamLine({
        actorKey: SNAKE_STREAM_ACTOR, actionKey: 'sync', resultKey: 'sync',
        resultParams: { n: added, m: enriched }, routine: true
      })
    }
  })
}
