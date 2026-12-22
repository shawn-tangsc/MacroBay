/** 「账本行写了但运行没跑成 → 当天补跑一次」的纯判据；状态表由能力注入。 */
export type SignalRunRetryPolicy = Readonly<{
  version: string
  retryKeySuffix: string
  maximumRetriesPerDay: number
  retryableRunStatuses: readonly string[]
}>

export function isRetryableRun(
  run: Readonly<{ status: string }> | undefined,
  policy: SignalRunRetryPolicy
): boolean {
  if (run === undefined) return false
  return policy.retryableRunStatuses.includes(run.status)
}
