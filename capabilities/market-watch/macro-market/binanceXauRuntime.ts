import type { JobRuntime } from '@platform/jobs'
import { createBinanceXauCollector, type BinanceXauCollectionResult } from './binanceXauCollector'
import { registerBinanceXauJob } from './binanceXauJob'
import { binanceXauPolicy, type BinanceXauFailureCode, type BinanceXauMarket } from './binanceXauPolicy'
import { createBinanceXauTransport, type BinanceXauTransport } from './binanceXauTransport'
import type { MacroMarketStore } from './macroMarketStore'

type Profile = Readonly<{ enabled?: boolean }>

export type BinanceXauRunResult =
  | BinanceXauCollectionResult
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'idle' }>
  | Readonly<{ state: 'unavailable'; failureCode: BinanceXauFailureCode }>

export type BinanceXauRuntime = Readonly<{
  run: (input?: Readonly<{ market?: BinanceXauMarket; force?: boolean }>) => Promise<BinanceXauRunResult>
}>

/**
 * Composition for the two Binance gold feeds. The reader's switches are read on every tick from
 * the source profiles; when no saved profile exists yet, a keyless source follows the same
 * default-enabled rule as the rest of the data-sources registry. Only one market's close history
 * is written per tick: perpetual first, spot only when the perpetual is unavailable or switched off.
 */
export function createBinanceXauRuntime(deps: Readonly<{
  store: MacroMarketStore
  jobRuntime: JobRuntime
  resolveProfile: (sourceId: string) => Promise<Profile>
  transport?: BinanceXauTransport
  fetchImpl?: typeof fetch
  now?: () => number
  onError?: (error: unknown, sourceId: string) => void
}>): BinanceXauRuntime {
  const now = deps.now ?? Date.now
  const collector = createBinanceXauCollector({
    transport: deps.transport ?? createBinanceXauTransport(deps.fetchImpl),
    store: deps.store,
    ...(deps.now ? { now: deps.now } : {})
  })
  let lastAttemptAtMs = Number.NEGATIVE_INFINITY

  async function enabled(sourceId: string): Promise<boolean> {
    const profile = await deps.resolveProfile(sourceId)
    // No saved profile yet means the keyless default: enabled. An explicit profile's switch wins.
    return profile.enabled !== false
  }

  const run = async (input: Readonly<{ market?: BinanceXauMarket; force?: boolean }> = {}): Promise<BinanceXauRunResult> => {
    const atMs = now()
    // Two source-owned jobs can fire for the same five-minute bucket; one tick owns the write.
    if (atMs - lastAttemptAtMs < 30_000) return { state: 'idle' }
    lastAttemptAtMs = atMs
    const [futuresEnabled, spotEnabled] = await Promise.all([
      enabled(binanceXauPolicy.futuresSourceId),
      enabled(binanceXauPolicy.spotSourceId)
    ])
    if (!futuresEnabled && !spotEnabled) {
      deps.store.note(binanceXauPolicy.notes.lastOutcome, 'disabled')
      return { state: 'disabled' }
    }
    const order: BinanceXauMarket[] = [
      ...(futuresEnabled ? ['futures' as const] : []),
      ...(spotEnabled ? ['spot' as const] : [])
    ]
    let failure: BinanceXauFailureCode | undefined
    for (const market of order) {
      const result = await collector.run(market, atMs)
      if (result.state === 'stored' || result.state === 'unchanged') {
        deps.store.note(binanceXauPolicy.notes.lastFailureCode, '')
        return result
      }
      if (result.state === 'unavailable') {
        failure = result.failureCode
        deps.onError?.(new Error(`binance-xau ${market} ${result.failureCode}`), market === 'futures' ? binanceXauPolicy.futuresSourceId : binanceXauPolicy.spotSourceId)
      }
    }
    const failureCode = failure ?? 'response-invalid'
    deps.store.note(binanceXauPolicy.notes.lastOutcome, `unavailable:${failureCode}`)
    deps.store.note(binanceXauPolicy.notes.lastFailureCode, failureCode)
    return { state: 'unavailable', failureCode }
  }

  registerBinanceXauJob(deps.jobRuntime, run)
  return { run }
}
