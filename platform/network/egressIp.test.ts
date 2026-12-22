import { describe, expect, it, vi } from 'vitest'

import type { ResolvedProxyRoute } from './proxySelfTest'
import {
  detectEgressIp,
  EGRESS_IP_ENDPOINTS,
  EGRESS_IP_TIMEOUT_MS,
  type EgressIpResult
} from './egressIp'

const IPV4 = '203.0.113.10'
const IPV6 = '2001:db8::1'

type Step =
  | Response
  | Error
  | ((url: string, init?: RequestInit) => Response | Promise<Response>)

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function createFetch(steps: readonly Step[]): {
  fetch: typeof fetch
  calls: Array<{ url: string; init?: RequestInit }>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), ...(init === undefined ? {} : { init }) })
    const step = steps[calls.length - 1]
    if (step === undefined) throw new Error('unexpected fetch call')
    if (step instanceof Error) throw step
    if (typeof step === 'function') return step(String(input), init)
    return step
  })
  return { fetch: impl as unknown as typeof fetch, calls }
}

function hangingResponse(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      const error = new Error('aborted')
      error.name = 'AbortError'
      reject(error)
    })
  })
}

function routeOf(raw: string): ResolvedProxyRoute {
  if (raw === 'DIRECT') return { raw, direct: true, endpoint: null }
  const endpoint = { host: '127.0.0.1', port: 7890 }
  return { raw, direct: false, endpoint }
}

describe('egress IP endpoints', () => {
  it('pins two HTTPS echo endpoints in the platform network constants', () => {
    expect(EGRESS_IP_ENDPOINTS.map((endpoint) => endpoint.url)).toEqual([
      'https://api64.ipify.org?format=json',
      'https://ifconfig.co/json'
    ])
    expect(EGRESS_IP_ENDPOINTS.every((endpoint) => endpoint.url.startsWith('https://'))).toBe(true)
    expect(Object.isFrozen(EGRESS_IP_ENDPOINTS)).toBe(true)
    expect(EGRESS_IP_TIMEOUT_MS).toBe(3_000)
  })
})

describe('detectEgressIp', () => {
  it('requests the primary with a credential-free GET and returns its IPv4', async () => {
    const { fetch, calls } = createFetch([jsonResponse({ ip: IPV4 })])
    const result = await detectEgressIp({ fetch, now: () => '2026-12-23T01:00:00.000Z' })

    expect(result).toEqual({
      state: 'available',
      ip: IPV4,
      family: 'ipv4',
      checkedAt: '2026-12-23T01:00:00.000Z'
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(EGRESS_IP_ENDPOINTS[0]?.url)
    const init = calls[0]?.init
    expect(init?.method).toBe('GET')
    expect(init?.cache).toBe('no-store')
    expect(init?.redirect).toBe('error')
    expect(init?.credentials).toBe('omit')
    expect(init?.referrerPolicy).toBe('no-referrer')
    expect(init?.body).toBeUndefined()
    expect(init?.headers).toEqual({ Accept: 'application/json' })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('falls back to the secondary endpoint after a primary failure and accepts IPv6', async () => {
    const { fetch, calls } = createFetch([
      () => new Response('busy', { status: 503 }),
      jsonResponse({ ip: IPV6, country: 'Example' })
    ])
    const result = await detectEgressIp({ fetch, now: () => 'now' })

    expect(result).toEqual({ state: 'available', ip: IPV6, family: 'ipv6', checkedAt: 'now' })
    expect(calls.map((call) => call.url)).toEqual(EGRESS_IP_ENDPOINTS.map((endpoint) => endpoint.url))
  })

  it('accepts public IPv4 and IPv6 addresses', async () => {
    const cases: ReadonlyArray<readonly [string, 'ipv4' | 'ipv6']> = [
      ['8.8.8.8', 'ipv4'],
      ['172.15.0.1', 'ipv4'],
      ['172.32.0.1', 'ipv4'],
      ['2606:4700:4700::1111', 'ipv6'],
      ['2001:db8::1', 'ipv6']
    ]
    for (const [ip, family] of cases) {
      const { fetch } = createFetch([jsonResponse({ ip })])
      const result = await detectEgressIp({ fetch, now: () => 't' })
      expect(result, ip).toEqual({ state: 'available', ip, family, checkedAt: 't' })
    }
  })

  it('rejects private, loopback, link-local and unspecified addresses as invalid-response', async () => {
    const rejected = [
      '192.168.1.10',
      '10.0.0.1',
      '127.0.0.1',
      '172.16.0.1',
      '172.31.255.255',
      '169.254.1.1',
      '0.0.0.0',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      '::',
      '::ffff:192.168.1.1'
    ]
    for (const ip of rejected) {
      const { fetch, calls } = createFetch([
        () => jsonResponse({ ip }),
        () => jsonResponse({ ip })
      ])
      const result = await detectEgressIp({ fetch, now: () => 't' })
      expect(result, ip).toEqual({ state: 'unavailable', reason: 'invalid-response', checkedAt: 't' })
      expect(calls, ip).toHaveLength(2)
    }
  })

  it('stops after a valid primary result without calling the fallback', async () => {
    const { fetch, calls } = createFetch([jsonResponse({ ip: IPV4 })])
    await detectEgressIp({ fetch })
    expect(calls).toHaveLength(1)
  })

  it('rejects missing, malformed or non-IP payloads as invalid-response on both endpoints', async () => {
    const invalidPayloads: ReadonlyArray<readonly [string, () => Response]> = [
      ['missing ip', () => jsonResponse({})],
      ['non-string ip', () => jsonResponse({ ip: 42 })],
      ['invalid IPv4 text', () => jsonResponse({ ip: '999.1.1.1' })],
      ['hostname instead of IP', () => jsonResponse({ ip: 'localhost' })],
      ['array instead of object', () => jsonResponse([IPV4])],
      ['non-JSON body', () => new Response('not json', { status: 200 })]
    ]
    for (const [label, makeResponse] of invalidPayloads) {
      const { fetch, calls } = createFetch([makeResponse, makeResponse])
      const result = await detectEgressIp({ fetch, now: () => 't' })
      expect(result, label).toEqual({ state: 'unavailable', reason: 'invalid-response', checkedAt: 't' })
      expect(calls, label).toHaveLength(2)
    }
  })

  it('rejects a response body larger than 4096 bytes as invalid-response', async () => {
    const oversized = JSON.stringify({ ip: IPV4, padding: 'x'.repeat(5_000) })
    const { fetch, calls } = createFetch([
      new Response(oversized, { status: 200 }),
      new Response(oversized, { status: 200 })
    ])
    const result = await detectEgressIp({ fetch, now: () => 't' })
    expect(result).toEqual({ state: 'unavailable', reason: 'invalid-response', checkedAt: 't' })
    expect(calls).toHaveLength(2)
  })

  it('aggregates two failed attempts by priority', async () => {
    const cases: ReadonlyArray<{
      name: string
      steps: readonly Step[]
      timeoutMs?: number
      expected: string
    }> = [
      { name: 'rate-limited over network-error', steps: [new Response('', { status: 429 }), new Response('', { status: 503 })], expected: 'rate-limited' },
      { name: 'rate-limited over invalid-response', steps: [new Response('', { status: 429 }), new Response('not json', { status: 200 })], expected: 'rate-limited' },
      { name: 'rate-limited over timeout', steps: [hangingResponse, new Response('', { status: 429 })], timeoutMs: 15, expected: 'rate-limited' },
      { name: 'timeout over network-error', steps: [hangingResponse, new Response('', { status: 503 })], timeoutMs: 15, expected: 'timeout' },
      { name: 'network-error over invalid-response', steps: [new Response('', { status: 503 }), new Response('not json', { status: 200 })], expected: 'network-error' },
      { name: 'network-error when fetch throws', steps: [new Error('network down'), new Error('network down')], expected: 'network-error' },
      { name: 'timeout when fetch rejects with AbortError', steps: [new Error('aborted'), new Error('aborted')], timeoutMs: 3_000, expected: 'timeout' }
    ]
    for (const testCase of cases) {
      if (testCase.name === 'timeout when fetch rejects with AbortError') {
        Object.assign(testCase.steps[0] as Error, { name: 'AbortError' })
        Object.assign(testCase.steps[1] as Error, { name: 'AbortError' })
      }
      const { fetch } = createFetch(testCase.steps)
      const result = await detectEgressIp({
        fetch,
        now: () => 't',
        ...(testCase.timeoutMs === undefined ? {} : { timeoutMs: testCase.timeoutMs })
      })
      expect(result, testCase.name).toEqual({
        state: 'unavailable',
        reason: testCase.expected,
        checkedAt: 't'
      })
    }
  })

  it('times out each endpoint through an AbortController and falls back', async () => {
    const signals: AbortSignal[] = []
    const trackedHang = (url: string, init?: RequestInit): Promise<Response> => {
      if (init?.signal !== undefined && init.signal !== null) signals.push(init.signal)
      return hangingResponse(url, init)
    }
    const { fetch, calls } = createFetch([trackedHang, jsonResponse({ ip: IPV4 })])
    const result = await detectEgressIp({ fetch, timeoutMs: 20, now: () => 't' })
    expect(result).toEqual({ state: 'available', ip: IPV4, family: 'ipv4', checkedAt: 't' })
    expect(calls).toHaveLength(2)
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(true)
  })

  it('still times out when fetch ignores the abort signal, then uses the fallback', async () => {
    const fallback = jsonResponse({ ip: IPV4 })
    const impl = vi.fn((url: string) => url === EGRESS_IP_ENDPOINTS[0]?.url ? new Promise<Response>(() => {}) : Promise.resolve(fallback))
    const result = await detectEgressIp({
      fetch: impl as unknown as typeof fetch,
      timeoutMs: 15,
      now: () => 't'
    })
    expect(result).toEqual({ state: 'available', ip: IPV4, family: 'ipv4', checkedAt: 't' })
    expect(impl).toHaveBeenCalledTimes(2)
  })

  it('reports proxy-error without fetching when the configured proxy is unreachable', async () => {
    const impl = vi.fn()
    const resolveProxyRoute = vi.fn(async (): Promise<ResolvedProxyRoute> => routeOf('PROXY 127.0.0.1:7890'))
    const isProxyReachable = vi.fn(async () => false)
    const result = await detectEgressIp({
      fetch: impl as unknown as typeof fetch,
      resolveProxyRoute,
      isProxyReachable,
      now: () => 't'
    })
    expect(result).toEqual({ state: 'unavailable', reason: 'proxy-error', checkedAt: 't' })
    expect(impl).not.toHaveBeenCalled()
    expect(resolveProxyRoute).toHaveBeenCalledWith(EGRESS_IP_ENDPOINTS[0]?.url)
    expect(isProxyReachable).toHaveBeenCalledWith({ host: '127.0.0.1', port: 7890 })
  })

  it('reports proxy-error when resolving the proxy route throws or the route has no endpoint', async () => {
    const throwingFetch = vi.fn()
    const throwing = await detectEgressIp({
      fetch: throwingFetch as unknown as typeof fetch,
      resolveProxyRoute: async () => { throw new Error('resolveProxy failed') },
      isProxyReachable: async () => true,
      now: () => 't'
    })
    expect(throwing).toEqual({ state: 'unavailable', reason: 'proxy-error', checkedAt: 't' })
    expect(throwingFetch).not.toHaveBeenCalled()

    const noEndpointFetch = vi.fn()
    const noEndpoint = await detectEgressIp({
      fetch: noEndpointFetch as unknown as typeof fetch,
      resolveProxyRoute: async () => ({ raw: 'WEIRD', direct: false, endpoint: null }),
      isProxyReachable: async () => true,
      now: () => 't'
    })
    expect(noEndpoint).toEqual({ state: 'unavailable', reason: 'proxy-error', checkedAt: 't' })
    expect(noEndpointFetch).not.toHaveBeenCalled()
  })

  it('reports proxy-error when the reachability probe throws', async () => {
    const impl = vi.fn()
    const result = await detectEgressIp({
      fetch: impl as unknown as typeof fetch,
      resolveProxyRoute: async () => routeOf('PROXY 127.0.0.1:7890'),
      isProxyReachable: async () => { throw new Error('probe failed') },
      now: () => 't'
    })
    expect(result).toEqual({ state: 'unavailable', reason: 'proxy-error', checkedAt: 't' })
    expect(impl).not.toHaveBeenCalled()
  })

  it('fetches through the proxy when the route is non-direct but reachable', async () => {
    const { fetch, calls } = createFetch([jsonResponse({ ip: IPV4 })])
    const isProxyReachable = vi.fn(async () => true)
    const result = await detectEgressIp({
      fetch,
      resolveProxyRoute: async () => routeOf('PROXY 127.0.0.1:7890'),
      isProxyReachable,
      now: () => 't'
    })
    expect(result).toEqual({ state: 'available', ip: IPV4, family: 'ipv4', checkedAt: 't' })
    expect(calls).toHaveLength(1)
    expect(isProxyReachable).toHaveBeenCalledWith({ host: '127.0.0.1', port: 7890 })
  })

  it('does not call the reachability probe for a DIRECT route', async () => {
    const { fetch, calls } = createFetch([jsonResponse({ ip: IPV4 })])
    const isProxyReachable = vi.fn(async () => false)
    const result = await detectEgressIp({
      fetch,
      resolveProxyRoute: async () => routeOf('DIRECT'),
      isProxyReachable,
      now: () => 't'
    })
    expect(result).toEqual({ state: 'available', ip: IPV4, family: 'ipv4', checkedAt: 't' })
    expect(calls).toHaveLength(1)
    expect(isProxyReachable).not.toHaveBeenCalled()
  })

  it('does not cache results across calls', async () => {
    let ip = IPV4
    const impl = vi.fn(async () => jsonResponse({ ip }))
    const first = await detectEgressIp({ fetch: impl as unknown as typeof fetch, now: () => 'first' })
    ip = IPV6
    const second = await detectEgressIp({ fetch: impl as unknown as typeof fetch, now: () => 'second' })
    expect(impl).toHaveBeenCalledTimes(2)
    expect(first).toMatchObject({ state: 'available', ip: IPV4 })
    expect(second).toMatchObject({ state: 'available', ip: IPV6 })
  })

  it('never writes the IP or response body to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined)
    )
    try {
      const { fetch } = createFetch([jsonResponse({ ip: IPV4 })])
      await detectEgressIp({ fetch, now: () => 't' })
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })
})
