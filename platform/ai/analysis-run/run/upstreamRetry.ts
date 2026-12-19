/**
 * 上游断流重试一次；三条边界：同一次运行内、同一触发键每 UTC 日一次、一次运行调用上限 3 次。
 */
export type UpstreamRetryDecision =
  | Readonly<{ retry: true }>
  | Readonly<{ retry: false; reason: 'not-aborted' | 'attempts-spent' | 'already-used-today' }>

export const analysisUpstreamRetryPolicy = Object.freeze({
  version: 'analysisUpstreamRetry.v1',
  retryableDetailCode: 'upstream-aborted' as const,
  backoffMs: 20_000,
  maximumCallsPerRun: 3,
  dailyWindowMs: 24 * 60 * 60 * 1_000
})

export function decideUpstreamRetry(input: Readonly<{
  failureDetailCode: string | null
  callsSpent: number
  lastRetryAt: string | null
  now: string
}>): UpstreamRetryDecision {
  if (input.failureDetailCode !== analysisUpstreamRetryPolicy.retryableDetailCode) return { retry: false, reason: 'not-aborted' }
  if (input.callsSpent >= analysisUpstreamRetryPolicy.maximumCallsPerRun - 1) return { retry: false, reason: 'attempts-spent' }
  if (input.lastRetryAt && input.lastRetryAt.slice(0, 10) === input.now.slice(0, 10)) {
    return { retry: false, reason: 'already-used-today' }
  }
  return { retry: true }
}

export function waitForRetry(backoffMs: number, signal: AbortSignal): Promise<'retry' | 'cancelled'> {
  if (signal.aborted) return Promise.resolve('cancelled')
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve('retry')
    }, backoffMs)
    function onAbort(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve('cancelled')
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
