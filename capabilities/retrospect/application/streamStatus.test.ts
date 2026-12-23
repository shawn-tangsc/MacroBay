import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'

import type { ConnectionsDocument } from './connectionStore'
import { exchangeCatalog } from '../sources/exchanges/catalog'
import { buildConnectionState } from './connectionStateView'
import { createHealthStore, emptyConnectionHealth, isHealthDocument, type ConnectionHealthRecord } from './healthStore'
import { createTradeService } from './tradeService'

const dirs: string[] = []
const NOW = '2026-12-23T12:00:00.000Z'

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'retrospect-stream-'))
  dirs.push(dir)
  return dir
}

function binanceDocument(overrides: Partial<ConnectionsDocument['connections'][number]> = {}): ConnectionsDocument {
  return {
    schemaVersion: 1,
    syncDefaults: { policy: 'balanced' },
    connections: [{
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance',
      enabled: true, tradeSyncEnabled: true, syncPolicy: 'realtime',
      credentialRef: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
      ...overrides
    }]
  }
}

class FakeSocket {
  static instances: FakeSocket[] = []
  onopen: ((event: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  closed = false
  constructor(readonly url: string) { FakeSocket.instances.push(this) }
  close(): void { this.closed = true }
  open(): void { this.onopen?.({}) }
  error(): void { this.onerror?.({}) }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}

describe('实时流状态落 health 与读口（B3-3b 必改 2）', () => {
  it('health.json 写入/重读保留 streams；旧文件缺字段可读；坏状态值拒绝', async () => {
    const store = createHealthStore(join(tmpDir(), 'health.json'))
    const empty = emptyConnectionHealth('binance', [])
    expect(isHealthDocument({ schemaVersion: 1, connections: { 'binance-primary': empty } })).toBe(true)
    const withStreams: ConnectionHealthRecord = Object.freeze({
      ...empty,
      streams: [{
        accountScope: 'spot', marketKind: 'spot' as const, status: 'live' as const,
        lastChangedAt: NOW, lastErrorCode: null
      }]
    })
    await store.write({ schemaVersion: 1, connections: { 'binance-primary': withStreams } })
    const reread = await store.read()
    expect(reread.connections['binance-primary']?.streams).toEqual(withStreams.streams)
    expect(isHealthDocument({ schemaVersion: 1, connections: { 'binance-primary': withStreams } })).toBe(true)
    const bad = {
      ...empty,
      streams: [{ accountScope: 'spot', marketKind: 'spot', status: 'flying', lastChangedAt: NOW, lastErrorCode: null }]
    }
    expect(isHealthDocument({ schemaVersion: 1, connections: { 'binance-primary': bad } })).toBe(false)
  })

  it('读口 slots[].streams：旧 health 缺字段按 disabled；有记录按闭集状态投影；OKX 无流为空数组', async () => {
    const definition = exchangeCatalog.find((entry) =>
      entry.listCategory === 'implemented' && entry.exchangeId === 'binance')
    expect(definition).toBeDefined()
    const document: ConnectionsDocument = {
      schemaVersion: 1,
      syncDefaults: { policy: 'balanced' },
      connections: [{
        connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance',
        enabled: true, tradeSyncEnabled: true, syncPolicy: 'realtime',
        credentialRef: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
        createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
      }]
    }
    const old = await buildConnectionState({
      catalog: exchangeCatalog, document,
      healthDocument: { schemaVersion: 1, connections: { 'binance-primary': emptyConnectionHealth('binance', []) } },
      credentialStore: { describeFields: async () => ({}) } as never,
      testingIds: new Set(), readAt: NOW
    })
    const oldBinance = old.slots.find((slot) => slot.exchangeId === 'binance')!
    expect(oldBinance.streams).toEqual([
      { accountScope: 'spot', marketKind: 'spot', status: 'disabled', lastChangedAt: null, lastErrorCode: null },
      { accountScope: 'derivative', marketKind: 'derivative', status: 'disabled', lastChangedAt: null, lastErrorCode: null }
    ])
    expect(old.slots.find((slot) => slot.exchangeId === 'okx')?.streams).toEqual([])

    const withHealth: ConnectionHealthRecord = Object.freeze({
      ...emptyConnectionHealth('binance', []),
      streams: [
        { accountScope: 'spot', marketKind: 'spot' as const, status: 'live' as const, lastChangedAt: NOW, lastErrorCode: null },
        {
          accountScope: 'derivative', marketKind: 'derivative' as const, status: 'blocked' as const,
          lastChangedAt: NOW, lastErrorCode: 'socket-closed'
        }
      ]
    })
    const next = await buildConnectionState({
      catalog: exchangeCatalog, document,
      healthDocument: { schemaVersion: 1, connections: { 'binance-primary': withHealth } },
      credentialStore: { describeFields: async () => ({}) } as never,
      testingIds: new Set(), readAt: NOW
    })
    expect(next.slots.find((slot) => slot.exchangeId === 'binance')?.streams.map((item) => item.status))
      .toEqual(['live', 'blocked'])

    // 交易同步时点/完成位：旧 health 缺字段按 null 读；有字段按值投影
    expect(oldBinance.lastTradeSyncAt).toBeNull()
    expect(oldBinance.tradeSyncComplete).toBeNull()
    const withSync: ConnectionHealthRecord = Object.freeze({
      ...emptyConnectionHealth('binance', []),
      lastTradeSyncAt: NOW, tradeSyncComplete: true
    })
    const syncState = await buildConnectionState({
      catalog: exchangeCatalog, document,
      healthDocument: { schemaVersion: 1, connections: { 'binance-primary': withSync } },
      credentialStore: { describeFields: async () => ({}) } as never,
      testingIds: new Set(), readAt: NOW
    })
    expect(syncState.slots.find((slot) => slot.exchangeId === 'binance')).toMatchObject({
      lastTradeSyncAt: NOW, tradeSyncComplete: true
    })
  })

  it('TradeService：建流→connecting/live 落 health 重读；目标移除/交易同步关闭→disabled 并关闭 socket', async () => {
    FakeSocket.instances = []
    let document = binanceDocument()
    let health: ConnectionHealthRecord | undefined
    const service = createTradeService({
      dataDir: tmpDir(), now: () => NOW,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (!url.includes('listenKey') && !url.includes('userDataStream')) throw new Error('unexpected URL')
        return new Response(JSON.stringify({ listenKey: url.includes('fapi') ? 'fut-key' : 'spot-key' }), { status: 200 })
      }) as unknown as typeof fetch,
      connectionStore: {
        read: async () => document,
        write: async () => undefined
      } as never,
      credentialStore: {
        readFields: async () => ({ ok: true as const, fields: { apiKey: 'k', apiSecret: 's' } })
      } as never,
      writeHealth: async (connectionId, mutate) => {
        expect(connectionId).toBe('binance-primary')
        health = mutate(health)
      },
      createPlatformWebSocket: () => FakeSocket as unknown as PlatformWebSocketConstructor
    })
    try {
      await service.reconcileStreams()
      await flush()
      expect(FakeSocket.instances).toHaveLength(2)
      expect(health?.streams?.map((item) => [item.marketKind, item.status]).sort())
        .toEqual([['derivative', 'connecting'], ['spot', 'connecting']])
      const spotSocket = FakeSocket.instances.find((socket) => socket.url.includes('stream.binance.com'))!
      spotSocket.open()
      await flush()
      expect(health?.streams?.find((item) => item.marketKind === 'spot')).toMatchObject({
        status: 'live', lastChangedAt: NOW, lastErrorCode: null
      })

      // 再次 reconcile 不得把仍在活动的 live 通道重置成 connecting 或新建 socket
      await service.reconcileStreams()
      await flush()
      expect(health?.streams?.find((item) => item.marketKind === 'spot')).toMatchObject({ status: 'live' })
      expect(FakeSocket.instances).toHaveLength(2)
      expect(spotSocket.closed).toBe(false)

      spotSocket.error()
      await flush()
      expect(health?.streams?.find((item) => item.marketKind === 'spot')).toMatchObject({
        status: 'reconnecting', lastErrorCode: 'socket-error'
      })

      document = binanceDocument({ tradeSyncEnabled: false })
      await service.reconcileStreams()
      await flush()
      expect(FakeSocket.instances.every((socket) => socket.closed)).toBe(true)
      expect(health?.streams?.every((item) => item.status === 'disabled')).toBe(true)
      expect(health?.streams?.every((item) => item.lastErrorCode === null)).toBe(true)
    } finally {
      service.close()
      await flush()
    }
  })

  it('启动真相：旧 health 有 live + 无 WebSocket 或目标已移除 → reconcile 后 disabled，读口不返回 live', async () => {
    const stale: ConnectionHealthRecord = Object.freeze({
      ...emptyConnectionHealth('binance', []),
      streams: [
        {
          accountScope: 'spot', marketKind: 'spot' as const, status: 'live' as const,
          lastChangedAt: NOW, lastErrorCode: null
        },
        {
          accountScope: 'derivative', marketKind: 'derivative' as const, status: 'reconnecting' as const,
          lastChangedAt: NOW, lastErrorCode: 'socket-closed'
        }
      ]
    })
    let health: ConnectionHealthRecord | undefined = stale
    const noSocketService = createTradeService({
      dataDir: tmpDir(), now: () => NOW,
      fetchImpl: (async () => { throw new Error('no network') }) as unknown as typeof fetch,
      connectionStore: { read: async () => binanceDocument(), write: async () => undefined } as never,
      credentialStore: { readFields: async () => ({ ok: true as const, fields: { apiKey: 'k', apiSecret: 's' } }) } as never,
      writeHealth: async (_connectionId, mutate) => { health = mutate(health) }
    })
    try {
      await noSocketService.reconcileStreams()
      expect(health?.streams?.map((item) => item.status)).toEqual(['disabled', 'disabled'])
      expect(health?.streams?.every((item) => item.lastErrorCode === null)).toBe(true)
      const state = await buildConnectionState({
        catalog: exchangeCatalog, document: binanceDocument(),
        healthDocument: { schemaVersion: 1, connections: { 'binance-primary': health! } },
        credentialStore: { describeFields: async () => ({}) } as never,
        testingIds: new Set(), readAt: NOW
      })
      expect(state.slots.find((slot) => slot.exchangeId === 'binance')?.streams
        .every((item) => item.status === 'disabled')).toBe(true)
    } finally {
      noSocketService.close()
    }

    FakeSocket.instances = []
    let withSocketService: ReturnType<typeof createTradeService> | undefined
    health = stale
    withSocketService = createTradeService({
      dataDir: tmpDir(), now: () => NOW,
      fetchImpl: (async () => { throw new Error('should not request') }) as unknown as typeof fetch,
      connectionStore: { read: async () => binanceDocument({ tradeSyncEnabled: false }), write: async () => undefined } as never,
      credentialStore: { readFields: async () => ({ ok: true as const, fields: { apiKey: 'k', apiSecret: 's' } }) } as never,
      writeHealth: async (_connectionId, mutate) => { health = mutate(health) },
      createPlatformWebSocket: () => FakeSocket as unknown as PlatformWebSocketConstructor
    })
    try {
      await withSocketService.reconcileStreams()
      expect(FakeSocket.instances).toHaveLength(0)
      expect(health?.streams?.every((item) => item.status === 'disabled')).toBe(true)
    } finally {
      withSocketService.close()
    }
  })
})
