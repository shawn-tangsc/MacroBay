import { CALENDAR_PRODUCT_ID, calendarJobId } from '../../application/eventWatchIdentity'
import type { JobDefinition, JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import type { MacroCalendarProviderProfileStore } from '../macroCalendarProviderProfileStore'
import { beginCalendarCollectionStreamLine, failCollectionStream } from '../calendarCollectionStreamLine'

export const beaOfficialReleaseJobPolicy = Object.freeze({
  handlerId: calendarJobId('refreshBeaOfficialReleases'),
  definitionId: calendarJobId('refreshBeaOfficialReleases.schedule'),
  schedulerIntervalMs: 15 * 60 * 1_000,
  jobTimeoutMs: 2 * 60 * 1_000,
  retryPolicy: { maxAttempts: 1, backoff: 'none' as const, baseDelayMs: 0, maxDelayMs: 0 },
  providerId: 'macro-calendar-bea'
})

export function createBeaOfficialReleaseJobRuntime(deps: Readonly<{
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule' | 'enqueueDefinition'>
  profiles: Pick<MacroCalendarProviderProfileStore, 'list'>
  refresh: { refresh: (input: { detectedAt: string; runId: string }, signal?: AbortSignal) => Promise<{ state: 'updated' | 'unchanged' | 'unavailable' }> }
  /**
   * 发布**落地之后**的同笔动作（用户 2026-11-25：别靠重启）。只有 `updated` 才调——
   * `unchanged` 是「这一轮没有新东西」，再跑一遍回刷是白花请求。
   *
   * 吞错：这一步失败不许把已经成功的采集变成失败，下一次轮询/下一次重启会再试。
   */
  onLanded?: () => Promise<void>
}>) {
  let disposed = false
  let initialized = false
  const active = new Map<string, { controller: AbortController; settled: Promise<void>; resolve: () => void }>()
  deps.jobRuntime.registerHandler(beaOfficialReleaseJobPolicy.handlerId, async (_payload, context) => {
    let resolve: () => void = () => undefined
    const settled = new Promise<void>((done) => { resolve = done })
    const controller = new AbortController(); active.set(context.jobRunId, { controller, settled, resolve })
    const abort = () => controller.abort(); context.signal.addEventListener('abort', abort, { once: true })
    const stream = beginCalendarCollectionStreamLine(beaOfficialReleaseJobPolicy.providerId)
    try {
      const result = await deps.refresh.refresh({ detectedAt: new Date().toISOString(), runId: context.jobRunId }, controller.signal)
      if (result.state === 'unavailable') {
        stream.fail({ reasonCode: 'response-unavailable' })
        throw new Error('BEA official release refresh unavailable.')
      }
      stream.finish()
      if (result.state === 'updated' && deps.onLanded !== undefined) {
        try { await deps.onLanded() } catch { /* 落地后的同步失败不许改写采集结果，下一轮再试。 */ }
      }
    } catch (error) {
      failCollectionStream(stream, error)
      throw error
    } finally { context.signal.removeEventListener('abort', abort); active.get(context.jobRunId)?.resolve(); active.delete(context.jobRunId) }
  })
  return Object.freeze({
    async initialize() {
      if (disposed || initialized) return
      initialized = true
      let profiles
      try { profiles = await deps.profiles.list() } catch { return }
      const enabled = profiles.filter((profile) => profile.providerId === beaOfficialReleaseJobPolicy.providerId && profile.enabled === true).length === 1
      if (!enabled) { deps.jobRuntime.removeSchedule(beaOfficialReleaseJobPolicy.definitionId); return }
      const definition: ScheduledJobDefinition = { id: beaOfficialReleaseJobPolicy.definitionId, owner: 'capability', capabilityId: 'event-watch', handlerId: beaOfficialReleaseJobPolicy.handlerId, title: 'Refresh BEA official release values', audience: 'user' as const, trigger: { kind: 'interval', intervalMs: beaOfficialReleaseJobPolicy.schedulerIntervalMs, anchor: 'lastComplete' }, payload: {}, concurrencyKey: beaOfficialReleaseJobPolicy.handlerId, timeoutMs: beaOfficialReleaseJobPolicy.jobTimeoutMs, retryPolicy: beaOfficialReleaseJobPolicy.retryPolicy }
      deps.jobRuntime.setSchedule(definition)
      try {
        await deps.jobRuntime.enqueueDefinition({ ...definition, trigger: { kind: 'startup' as const } })
      } catch {
        // Startup enqueue failure is intentionally contained; the interval remains armed.
      }
    },
    async dispose() {
      disposed = true
      deps.jobRuntime.removeSchedule(beaOfficialReleaseJobPolicy.definitionId)
      const activeRuns = [...active.values()]
      activeRuns.forEach(({ controller }) => controller.abort())
      await Promise.allSettled(activeRuns.map(({ settled }) => settled))
    }
  })
}
