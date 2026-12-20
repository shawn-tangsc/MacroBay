import type { JobRuntime, ManagedWorkerRuntime } from '@platform/jobs'

import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'
import { INTELLIGENCE_COLLECT_SOURCE_JOB, sourceCollectJobDefinitionId, sourceCollectWorkerId } from '../contracts/jobIds'

const STREAM_HANDLER_ID = jobDefinitionIdOf('market-intelligence', 'streamWorker')

/** 源采集作业定义 id 的唯一拼装机制在 `@capabilities/data-sources`（迁移期旧字符串，零变化）。 */
export const intelligenceCollectJobId = sourceCollectJobDefinitionId

export const intelligenceWorkerId = sourceCollectWorkerId

export type SourceRuntimeOrchestrator = {
  reconcile: (config: IntelligenceSourceConfig) => void
  remove: (sourceId: string) => void
  runNow: (config: IntelligenceSourceConfig) => Promise<{ action: 'queued-job' | 'restarted-worker' }>
}

export function createSourceRuntimeOrchestrator(deps: {
  jobRuntime: JobRuntime
  workerRuntime?: ManagedWorkerRuntime
  /** 作业/worker 归属的产品 id（迁移期由产品装配注入；能力包不写产品 id 字面量）。 */
  productId: string
}): SourceRuntimeOrchestrator {
  let streamHandlerRegistered = false

  function ensureStreamHandler(): void {
    if (!deps.workerRuntime || streamHandlerRegistered) return
    try {
      deps.workerRuntime.registerHandler(STREAM_HANDLER_ID, async (_payload, context) => {
        await context.markLive()
        await new Promise((resolve) => setTimeout(resolve, 60_000))
      })
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('already registered')) {
        throw error
      }
    }
    streamHandlerRegistered = true
  }

  return {
    reconcile(config) {
      this.remove(config.sourceId)
      if (!config.enabled) return

      if (config.desiredRuntimeState === 'live') {
        ensureStreamHandler()
        void deps.workerRuntime?.setDesiredWorker({
          id: intelligenceWorkerId(config.sourceId),
          owner: 'product',
          productId: deps.productId,
          handlerId: STREAM_HANDLER_ID,
          title: config.sourceName,
          payload: { sourceId: config.sourceId },
          restartPolicy: {
            maxAttempts: 5,
            backoff: 'exponential',
            baseDelayMs: 2000,
            maxDelayMs: 60000
          },
          heartbeatPolicy: {
            expectedIntervalMs: 30_000,
            missedHeartbeatLimit: 2
          }
        })
        return
      }

      if (config.collectionPreset === 'manual') {
        return
      }

      const intervalMs = (config.pollingIntervalSec ?? 900) * 1000
      const jobId = intelligenceCollectJobId(config.sourceId)
      deps.jobRuntime.setSchedule(buildCollectJobDefinition(config, deps.productId, {
        kind: 'interval',
        intervalMs,
        anchor: 'lastComplete'
      }))
      // 启动时自动补采：进启动静默窗（用户的「立即采集」走 runNow，不在这里）。
      void deps.jobRuntime.enqueueManual(jobId, { deferDuringStartupQuiet: true }).catch(() => undefined)
    },
    remove(sourceId) {
      deps.jobRuntime.removeSchedule(intelligenceCollectJobId(sourceId))
      void deps.workerRuntime?.removeDesiredWorker(intelligenceWorkerId(sourceId))
    },
    async runNow(config) {
      if (config.desiredRuntimeState === 'live') {
        ensureStreamHandler()
        const workerId = intelligenceWorkerId(config.sourceId)
        if (deps.workerRuntime?.getWorker(workerId)) {
          await deps.workerRuntime.restartWorker(workerId)
        } else {
          await deps.workerRuntime?.setDesiredWorker({
            id: workerId,
            owner: 'product',
            productId: deps.productId,
            handlerId: STREAM_HANDLER_ID,
            title: config.sourceName,
            payload: { sourceId: config.sourceId },
            restartPolicy: {
              maxAttempts: 5,
              backoff: 'exponential',
              baseDelayMs: 2000,
              maxDelayMs: 60000
            },
            heartbeatPolicy: {
              expectedIntervalMs: 30_000,
              missedHeartbeatLimit: 2
            }
          })
        }
        return { action: 'restarted-worker' }
      }

      await deps.jobRuntime.enqueueDefinition(buildCollectJobDefinition(config, deps.productId, { kind: 'manual' }))
      return { action: 'queued-job' }
    }
  }
}

function buildCollectJobDefinition(
  config: IntelligenceSourceConfig,
  productId: string,
  trigger: { kind: 'manual' } | { kind: 'interval'; intervalMs: number; anchor: 'lastStart' | 'lastComplete' }
) {
  return {
    id: intelligenceCollectJobId(config.sourceId),
    owner: 'product' as const,
    productId,
    handlerId: INTELLIGENCE_COLLECT_SOURCE_JOB,
    title: `Collect ${config.sourceName}`,
    audience: 'user' as const,
    trigger,
    payload: { sourceId: config.sourceId },
    concurrencyKey: `${productId}:${config.sourceId}`,
    retryPolicy: {
      maxAttempts: 3,
      backoff: 'exponential' as const,
      baseDelayMs: 5000,
      maxDelayMs: 300000
    }
  }
}
