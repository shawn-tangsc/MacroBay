import type { JobRuntime } from '@platform/jobs'

import { createIntelligenceArchiveService } from '../application/intelligenceArchiveService'
import { createIntelligenceReplayService } from '../application/intelligenceReplayService'
import {
  deferredIntelligencePipeline,
  deferredRawRecordStore,
  deferredTranslationService,
  derivativesSourceRefresh,
  fundsLedgerSourceRefresh,
  readAgentRoleName,
  type SourceRuntimeReadPortLookup
} from '../application/sourceRuntimeReadPorts'
import { registerIntelligenceJobs } from './registerIntelligenceJobs'

/** data-sources 的采集/流水线作业：经统一端口注册，依赖从能力读口晚绑定。 */
export function registerDataSourceSourceJobs(input: Readonly<{
  productId: string
  dataDir: string
  archiveBaseDir: string
  jobRuntime: JobRuntime
  lookup: SourceRuntimeReadPortLookup
}>): void {
  const pipeline = deferredIntelligencePipeline(input.lookup)
  const rawRecordStore = deferredRawRecordStore(input.lookup)
  const translationService = deferredTranslationService(input.lookup)
  const archiveService = createIntelligenceArchiveService({
    rawRecordStore,
    archiveBaseDir: input.archiveBaseDir,
    compactTranslationRecords: async (retentionMode) => {
      const result = await translationService.compactDerivedRecords({ retentionMode })
      return result.removedCount
    }
  })
  const replayService = createIntelligenceReplayService({
    pipeline,
    enqueueJob: async (jobId, payload) => {
      await input.jobRuntime.enqueueDefinition({
        id: `${jobId}:${String(payload.sourceId ?? 'global')}:${Date.now()}`,
        owner: 'product',
        productId: input.productId,
        handlerId: jobId,
        title: `Intelligence ${jobId.split('.').pop()}`,
        trigger: { kind: 'manual' },
        payload
      }, { bypassStartupQuiet: true })
    }
  })
  const jobDeps: Parameters<typeof registerIntelligenceJobs>[1] = {
    productId: input.productId,
    pipeline,
    rawRecordStore,
    archiveService,
    replayService,
    translationService,
    roleNameOf: (actorKey, language) => readAgentRoleName(input.lookup, actorKey, language),
    get capitalConditions() {
      const capital = fundsLedgerSourceRefresh(input.lookup)?.capitalConditions
      if (capital === undefined) return undefined
      return {
        refresh: () => capital.refresh(),
        ...(capital.describeRefresh === undefined ? {} : { describeRefresh: capital.describeRefresh })
      }
    },
    get etfFlowHistory() { return fundsLedgerSourceRefresh(input.lookup)?.etfFlowHistory },
    get fundingRateHistory() { return derivativesSourceRefresh(input.lookup)?.fundingRateHistory },
    get openInterest() { return derivativesSourceRefresh(input.lookup)?.openInterest }
  }
  registerIntelligenceJobs(input.jobRuntime, jobDeps)
}
