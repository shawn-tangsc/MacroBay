import type { JobRuntime } from '@platform/jobs'
import { binanceXauPolicy, type BinanceXauMarket } from './binanceXauPolicy'
import { MARKET_WATCH_PRODUCT_ID } from './marketWatchIdentity'
import { BINANCE_XAU_COLLECT_JOB_ID, BINANCE_XAU_SPOT_COLLECT_JOB_ID } from '../contracts/jobIds'

export { BINANCE_XAU_COLLECT_JOB_ID, BINANCE_XAU_SPOT_COLLECT_JOB_ID } from '../contracts/jobIds'

function jobIdOf(market: BinanceXauMarket): string {
  return market === 'futures' ? BINANCE_XAU_COLLECT_JOB_ID : BINANCE_XAU_SPOT_COLLECT_JOB_ID
}

/**
 * One five-minute clock per enabled market. Both definitions share the collector handler: the
 * runtime picks the enabled legs in priority order, so arming both schedules only means the
 * reader can switch one off without stopping the other.
 */
export function binanceXauJobDefinitions(market: BinanceXauMarket): readonly Readonly<Record<string, unknown>>[] {
  const id = jobIdOf(market)
  const definition = {
    id, owner: 'product' as const, productId: MARKET_WATCH_PRODUCT_ID,
    handlerId: BINANCE_XAU_COLLECT_JOB_ID,
    title: market === 'futures' ? 'Collect Binance XAU perpetual' : 'Collect Binance XAU spot',
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: binanceXauPolicy.intervalMs, anchor: 'lastComplete' as const },
    payload: { market }
  }
  return [definition, { ...definition, id: `${id}:startup`, trigger: { kind: 'manual' as const }, payload: { market, startup: true } }]
}

export function registerBinanceXauJob(
  jobRuntime: JobRuntime,
  run: (input?: Readonly<{ market?: BinanceXauMarket; force?: boolean }>) => Promise<unknown>
): void {
  jobRuntime.registerHandler(BINANCE_XAU_COLLECT_JOB_ID, async (payload: unknown) => {
    const record = payload !== null && typeof payload === 'object' ? payload as Readonly<Record<string, unknown>> : {}
    const market = record.market === 'spot' ? 'spot' as const : record.market === 'futures' ? 'futures' as const : undefined
    const force = record.startup === true
    await run({ ...(market === undefined ? {} : { market }), ...(force ? { force: true } : {}) })
  })
  for (const market of ['futures', 'spot'] as const) {
    const startup = binanceXauJobDefinitions(market)[1]
    void jobRuntime.enqueueDefinition(startup as never).catch(() => undefined)
  }
}
