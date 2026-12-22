import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { MARKET_WATCH_PUBLIC_QUERY_METHODS } from '../../contracts/publicQueryMethods'
import {
  divergenceUnavailable,
  isCanonicalDivergenceTime,
  isMarketDivergenceResult,
  type MarketDivergenceResult
} from '../../contracts/marketDivergence'

/**
 * The renderer's only door to the cross-panel reading.
 *
 * Validated by the same contract function the IPC handler uses, so a shape one side accepts
 * cannot become a blank card on the other.
 */
export const marketDivergenceClient = {
  async query(input: Readonly<{ asOf: string }>): Promise<MarketDivergenceResult> {
    try {
      if (!isCanonicalDivergenceTime(input.asOf)) return divergenceUnavailable()
      const value = await invokeRegisteredMethod(
        MARKET_WATCH_PUBLIC_QUERY_METHODS.queryMarketDivergence,
        { asOf: input.asOf }
      )
      return isMarketDivergenceResult(value, input.asOf) ? value : divergenceUnavailable('bad-answer')
    } catch {
      return divergenceUnavailable()
    }
  }
}

export type MarketDivergenceClient = typeof marketDivergenceClient
