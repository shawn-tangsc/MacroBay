import { getPlatformFetch } from '@platform/network/platformFetch'

import type { DashboardSourceConnectionResult } from '../contracts/sourceConnection'
import { dashboardSourceSurfacePolicy } from '../schema/intelligenceSourcesContracts'

type DashboardSourceConnectionId = 'alternative-fear-greed' | 'binance-futures-positioning' | 'defillama-stablecoins'
type DashboardSourceConnectionRequest = Readonly<{
  sourceId: DashboardSourceConnectionId
  url: string
  responseContainer: 'object-data-array' | 'array' | 'stablecoin-core'
}>

export const dashboardSourceConnectionPolicy = {
  sourceIds: dashboardSourceSurfacePolicy.connectionProbeSourceIds,
  requests: [
    {
      sourceId: 'alternative-fear-greed',
      url: 'https://api.alternative.me/fng/?limit=1',
      responseContainer: 'object-data-array'
    },
    {
      sourceId: 'binance-futures-positioning',
      url: 'https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1',
      responseContainer: 'array'
    },
    {
      sourceId: 'defillama-stablecoins',
      url: 'https://stablecoins.llama.fi/stablecoins',
      responseContainer: 'stablecoin-core'
    }
  ] as const satisfies readonly DashboardSourceConnectionRequest[]
} as const

export type DashboardSourceConnectionTransportPolicy = Readonly<{
  requestTimeoutMs: number
  responseAcceptedMaxBytes: number
  redirectMode: 'error' | 'follow' | 'manual'
}>

export type DashboardSourceConnectionServiceDeps = Readonly<{
  transportPolicy: DashboardSourceConnectionTransportPolicy
  /** 稳定币来源的容器判定由 owning capability 的解析器注入（data-sources 不反向 import 能力包）。 */
  parseStablecoinCore: (value: unknown) => Readonly<{ state: string }>
}>

export type DashboardSourceConnectionService = {
  testConnection: (sourceId: unknown) => Promise<DashboardSourceConnectionResult>
}

/** Owns Dashboard-only fixed probes; it never uses the health-writing generic probe. */
export function createDashboardSourceConnectionService(
  deps: DashboardSourceConnectionServiceDeps
): DashboardSourceConnectionService {
  return {
    async testConnection(sourceId) {
      const request = fixedRequest(sourceId)
      return request ? requestFixedConnection(request, deps) : responseUnavailable()
    }
  }
}

async function requestFixedConnection(
  request: DashboardSourceConnectionRequest,
  deps: DashboardSourceConnectionServiceDeps
): Promise<DashboardSourceConnectionResult> {
  const controller = new AbortController()
  let timedOut = false
  let responseReceived = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, deps.transportPolicy.requestTimeoutMs)
  try {
    const response = await getPlatformFetch()(request.url, {
      method: 'GET',
      signal: controller.signal,
      redirect: deps.transportPolicy.redirectMode
    })
    responseReceived = true
    if (!isSuccessStatus(response.status)) return responseUnavailable()
    const declaredBytes = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredBytes) && declaredBytes > deps.transportPolicy.responseAcceptedMaxBytes) return responseUnavailable()
    const body = await response.text()
    if (typeof body !== 'string' || new TextEncoder().encode(body).byteLength > deps.transportPolicy.responseAcceptedMaxBytes) return responseUnavailable()
    return hasExpectedContainer(body, request.responseContainer, deps.parseStablecoinCore) ? { state: 'succeeded' } : responseUnavailable()
  } catch {
    if (timedOut) return requestTimeout()
    return responseReceived ? responseUnavailable() : transportUnavailable()
  } finally {
    clearTimeout(timeout)
  }
}

function fixedRequest(sourceId: unknown): DashboardSourceConnectionRequest | undefined {
  return typeof sourceId === 'string'
    ? dashboardSourceConnectionPolicy.requests.find((request) => request.sourceId === sourceId)
    : undefined
}

function isSuccessStatus(status: unknown): status is number {
  return typeof status === 'number' && Number.isInteger(status) && status >= 200 && status < 300
}

function hasExpectedContainer(
  body: string,
  expected: DashboardSourceConnectionRequest['responseContainer'],
  parseStablecoinCore: (value: unknown) => Readonly<{ state: string }>
): boolean {
  try {
    const value = JSON.parse(body) as unknown
    if (expected === 'array') return Array.isArray(value)
    if (expected === 'stablecoin-core') return parseStablecoinCore(value).state === 'available'
    if (!isDataRecord(value)) return false
    const descriptor = Object.getOwnPropertyDescriptor(value, 'data')
    return Boolean(descriptor && descriptor.enumerable === true && 'value' in descriptor && Array.isArray(descriptor.value))
  } catch {
    return false
  }
}

function isDataRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype)
}
function transportUnavailable(): DashboardSourceConnectionResult { return { state: 'failed', failureCode: 'transport-unavailable' } }
function requestTimeout(): DashboardSourceConnectionResult { return { state: 'failed', failureCode: 'request-timeout' } }
function responseUnavailable(): DashboardSourceConnectionResult { return { state: 'failed', failureCode: 'response-unavailable' } }
