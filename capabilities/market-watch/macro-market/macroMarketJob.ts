import type { JobRuntime } from '@platform/jobs'
import { macroMarketPolicy } from './macroMarketPolicy'
import { MARKET_WATCH_PRODUCT_ID } from './marketWatchIdentity'
import { MACRO_MARKET_COLLECT_JOB_ID } from '../contracts/jobIds'

export { MACRO_MARKET_COLLECT_JOB_ID } from '../contracts/jobIds'
export const MACRO_MARKET_PRODUCT_ID = MARKET_WATCH_PRODUCT_ID

/** A five-minute clock: the plan decides which of those ticks actually spends a credit. */
export function macroMarketJobDefinitions(): readonly Readonly<Record<string, unknown>>[] {
  const definition = {
    id: MACRO_MARKET_COLLECT_JOB_ID, owner: 'product' as const, productId: MACRO_MARKET_PRODUCT_ID,
    handlerId: MACRO_MARKET_COLLECT_JOB_ID, title: 'Collect the macro market series',
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: macroMarketPolicy.creditBudget.jobIntervalMinutes * 60_000, anchor: 'lastComplete' as const },
    payload: {}
  }
  // The startup tick carries a flag: it looks immediately instead of waiting for the cadence.
  return [definition, { ...definition, id: `${MACRO_MARKET_COLLECT_JOB_ID}:startup`, trigger: { kind: 'manual' as const }, payload: { startup: true } }]
}

/**
 * Registers the collector. The startup run matters: an interval anchored to the last complete
 * period would leave a reader who opens the app at 09:02 without a dollar level until 09:05, and
 * the level they see then would be the first one ever fetched rather than the latest.
 *
 * The interval itself is not armed here: a source that is switched off must own no job registration
 * (user, 2026-11-11), so the schedule belongs to the single enable gate in `intelligenceSourcesService`
 * (`sourceOwnedJobSchedules`). A disabled source's startup tick still reaches this handler once and
 * returns `disabled` without spending a request.
 */
export function registerMacroMarketJob(jobRuntime: JobRuntime, run: (atMs?: number, options?: Readonly<{ force?: boolean }>) => Promise<unknown>): void {
  jobRuntime.registerHandler(MACRO_MARKET_COLLECT_JOB_ID, async (payload: unknown) => {
    const startup = Boolean(payload && typeof payload === 'object' && (payload as { startup?: unknown }).startup)
    await run(undefined, startup ? { force: true } : {})
  })
  const [, startup] = macroMarketJobDefinitions()
  void jobRuntime.enqueueDefinition(startup as never).catch(() => undefined)
}
