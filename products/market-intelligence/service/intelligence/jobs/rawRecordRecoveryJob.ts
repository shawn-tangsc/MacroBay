/**
 * 产品薄装配：定时回捞机制已迁入 `@capabilities/data-sources`
 * （`application/rawRecordRecoveryJob`）。这里只注入产品身份、作业标题与下游入队。
 */
import type { JobRuntime } from '@platform/jobs'
import {
  RAW_RECORD_RECOVERY_INTERVAL_MS,
  rawRecordRecoveryDefinition as rawRecordRecoveryDefinitionIn,
  registerRawRecordRecoveryJob as registerRawRecordRecoveryJobIn,
  type RawRecordRecoveryRegistration
} from '@capabilities/data-sources'

import type { IntelligencePipeline } from '../../../application/intelligencePipeline'
import { enqueueIntelligencePipelineJobs } from './enqueueIntelligencePipelineJobs'

const PRODUCT_ID = 'market-intelligence'
const DEFINITION_ID = 'market-intelligence.recover-pending-raw-records'

const TITLE = {
  'zh-CN': '补齐待归一化的原始记录',
  'en-US': 'Recover pending raw records'
} as const

export { RAW_RECORD_RECOVERY_INTERVAL_MS }

export type RawRecordRecoveryDeps = Readonly<{
  normalizeRawRecords: IntelligencePipeline['normalizeRawRecords']
  pendingRawRecordCount?: () => number
}>

const registration: RawRecordRecoveryRegistration = {
  productId: PRODUCT_ID,
  definitionId: DEFINITION_ID,
  title: TITLE,
  enqueueJobs: (jobRuntime, jobIds, payload) =>
    enqueueIntelligencePipelineJobs(jobRuntime, jobIds, payload)
}

export function rawRecordRecoveryDefinition(): Readonly<Record<string, unknown>> {
  return rawRecordRecoveryDefinitionIn(registration)
}

export function registerRawRecordRecoveryJob(
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'enqueueDefinition'>,
  deps: RawRecordRecoveryDeps
): void {
  registerRawRecordRecoveryJobIn(jobRuntime, deps, registration)
}
