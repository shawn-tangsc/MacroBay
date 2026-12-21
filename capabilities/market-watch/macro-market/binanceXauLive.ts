import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'
import { createBinanceXauStream } from './binanceXauStream'
import { createGoldLiveRuntime, type GoldLiveRuntime, type GoldLiveScheduler } from './goldLiveRuntime'
import { binanceXauPolicy } from './binanceXauPolicy'

type Profile = Readonly<{ enabled?: boolean }>

/**
 * The live gold leg from Binance: the perpetual's `aggTrade` stream is primary, the spot `trade`
 * stream is the fallback when the perpetual is switched off or its socket fails. The two feeds
 * are the same instrument; only one is connected at a time so a single price never fuses two
 * markets. No credential is needed; the sources' own profile switches decide whether to connect.
 */
export function createBinanceXauLive(deps: Readonly<{
  resolveProfile: (sourceId: string) => Promise<Profile>
  createWebSocket?: () => PlatformWebSocketConstructor
  onError?: (error: unknown) => void
  now?: () => number
  scheduler?: GoldLiveScheduler
  random?: () => number
}>): GoldLiveRuntime {
  let useSpot = false
  let futuresEnabled = true
  let spotEnabled = true

  return createGoldLiveRuntime({
    resolveProfile: async () => {
      const [futures, spot] = await Promise.all([
        deps.resolveProfile(binanceXauPolicy.futuresSourceId),
        deps.resolveProfile(binanceXauPolicy.spotSourceId)
      ])
      futuresEnabled = futures.enabled !== false
      spotEnabled = spot.enabled !== false
      const enabled = futuresEnabled || spotEnabled
      if (!futuresEnabled && spotEnabled) useSpot = true
      if (futuresEnabled && !spotEnabled) useSpot = false
      return { enabled, ...(enabled ? { credentialRef: 'public' } : {}) }
    },
    getCredential: async () => 'public',
    createStream: (input) => {
      if (deps.createWebSocket === undefined) throw new Error('dependency-unavailable')
      return createBinanceXauStream({
        platformWebSocket: deps.createWebSocket(),
        url: useSpot ? binanceXauPolicy.endpoints.spotStreamUrl : binanceXauPolicy.endpoints.futuresStreamUrl,
        now: input.now,
        scheduler: input.scheduler,
        onState: (state, failure) => {
          if (state === 'live') useSpot = false
          if (state === 'unavailable') {
            if (!useSpot && spotEnabled) useSpot = true
            else if (useSpot && futuresEnabled) useSpot = false
          }
          input.onState(state, failure)
        }
      })
    },
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.scheduler === undefined ? {} : { scheduler: deps.scheduler }),
    ...(deps.random === undefined ? {} : { random: deps.random }),
    ...(deps.onError === undefined ? {} : { onError: deps.onError })
  })
}
