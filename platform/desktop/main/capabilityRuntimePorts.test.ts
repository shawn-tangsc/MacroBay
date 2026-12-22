import { beforeEach, describe, expect, it, vi } from 'vitest'

const { resolveProxyMock, proxyReachableMock, fetchMock } = vi.hoisted(() => ({
  resolveProxyMock: vi.fn(async (_url: string): Promise<string> => 'DIRECT'),
  proxyReachableMock: vi.fn(async (_endpoint: { host: string; port: number }): Promise<boolean> => true),
  fetchMock: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> =>
    new Response(JSON.stringify({ ip: '203.0.113.10' }), { status: 200 }))
}))

vi.mock('electron', () => ({
  session: { defaultSession: { resolveProxy: resolveProxyMock } },
  net: { fetch: fetchMock }
}))

vi.mock('../../network/proxySelfTest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../network/proxySelfTest')>()
  return { ...actual, isProxyEndpointReachable: proxyReachableMock }
})

import { EGRESS_IP_ENDPOINTS } from '../../network/egressIp'
import { createDesktopCapabilityRuntimePorts } from './capabilityRuntimePorts'

function createPorts() {
  return createDesktopCapabilityRuntimePorts({
    productId: 'crypto',
    dataDir: '/tmp/egress-ip-port-test',
    now: () => '2026-12-23T01:00:00.000Z',
    jobRuntime: {} as never,
    eventBusRuntime: {} as never,
    ipc: { register: vi.fn(), emit: vi.fn() },
    notifications: {} as never,
    platformFetch: fetchMock as unknown as typeof fetch,
    getNetworkSettings: async () => ({} as never),
    createPlatformWebSocket: () => ({} as never),
    getAppLanguage: async () => 'zh-CN',
    getTimeZone: () => 'UTC',
    getProviderState: async () => ({ providers: [] } as never),
    structuredModelInvocation: {} as never
  })
}

beforeEach(() => {
  resolveProxyMock.mockReset().mockResolvedValue('DIRECT')
  proxyReachableMock.mockReset().mockResolvedValue(true)
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ ip: '203.0.113.10' }), { status: 200 }))
})

describe('desktop capability runtime ports egress IP probe', () => {
  it('injects probeEgressIp backed by platformFetch and Electron proxy resolution', async () => {
    const ports = createPorts()
    expect(ports.probeEgressIp).toBeTypeOf('function')

    const result = await ports.probeEgressIp?.()
    expect(result).toEqual({
      state: 'available',
      ip: '203.0.113.10',
      family: 'ipv4',
      checkedAt: '2026-12-23T01:00:00.000Z'
    })
    expect(resolveProxyMock).toHaveBeenCalledWith(EGRESS_IP_ENDPOINTS[0]?.url)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(EGRESS_IP_ENDPOINTS[0]?.url)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit'
    })
  })

  it('uses parseResolvedProxy and the reachability probe to report proxy-error without fetching', async () => {
    resolveProxyMock.mockResolvedValue('PROXY 127.0.0.1:7890')
    proxyReachableMock.mockResolvedValue(false)
    const ports = createPorts()

    const result = await ports.probeEgressIp?.()
    expect(result).toEqual({
      state: 'unavailable',
      reason: 'proxy-error',
      checkedAt: '2026-12-23T01:00:00.000Z'
    })
    expect(proxyReachableMock).toHaveBeenCalledWith({ host: '127.0.0.1', port: 7890 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
