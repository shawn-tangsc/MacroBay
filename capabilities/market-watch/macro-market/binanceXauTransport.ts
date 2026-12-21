import { getPlatformFetch } from '@platform/network/platformFetch'
import { binanceXauPolicy, type BinanceXauFailureCode } from './binanceXauPolicy'

export type BinanceXauTransportResult =
  | Readonly<{ state: 'ok'; status: number; body: unknown }>
  | Readonly<{ state: 'unavailable'; failureCode: BinanceXauFailureCode }>

export type BinanceXauTransport = (url: string) => Promise<BinanceXauTransportResult>

/** The public market host; no credential travels in this URL, and failures collapse to codes. */
export function createBinanceXauTransport(fetchImpl: typeof fetch = getPlatformFetch()): BinanceXauTransport {
  return async url => {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(binanceXauPolicy.timeoutMs) })
      const text = await response.text()
      if (text.length > binanceXauPolicy.maxBodyBytes) return { state: 'unavailable', failureCode: 'response-invalid' }
      let body: unknown
      try { body = JSON.parse(text) } catch { return { state: 'unavailable', failureCode: 'response-invalid' } }
      return { state: 'ok', status: response.status, body }
    } catch {
      return { state: 'unavailable', failureCode: 'transport-unavailable' }
    }
  }
}
