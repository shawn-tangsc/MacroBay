import {
  isRetryableRun as platformIsRetryableRun,
  type SignalRunRetryPolicy
} from '@platform/ai/analysis-run/run/signalRunRetry'

/** 产品侧信号补跑策略常量；判据机制在平台 `run/signalRunRetry`。 */
export type { SignalRunRetryPolicy }

export const signalRunRetryPolicy: SignalRunRetryPolicy = Object.freeze({
  version: 'signalRunRetryPolicy.v1',
  retryKeySuffix: ':retry1',
  maximumRetriesPerDay: 1,
  retryableRunStatuses: Object.freeze(['failed'])
})

export function isRetryableRun(run: Readonly<{ status: string }> | undefined): boolean {
  return platformIsRetryableRun(run, signalRunRetryPolicy)
}
