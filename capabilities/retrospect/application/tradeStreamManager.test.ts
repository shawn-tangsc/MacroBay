import { describe, expect, it, vi } from 'vitest'

import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'

import { createTradeStreamManager, type TradeStreamTarget } from './tradeStreamManager'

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
  message(value: unknown): void { this.onmessage?.({ data: JSON.stringify(value) }) }
  error(): void { this.onerror?.({}) }
  closeEvent(): void { this.onclose?.({}) }
}

type Timer = { fn: () => void; ms: number; cancelled: boolean }

function harness(): {
  timers: Timer[]
  runTimers: (ms?: number) => void
  flush: () => Promise<void>
  createPlatformWebSocket: () => PlatformWebSocketConstructor
} {
  const timers: Timer[] = []
  const flush = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve() }
  return {
    timers, flush,
    runTimers: (ms?: number) => {
      for (const timer of [...timers]) {
        if (timer.cancelled || (ms !== undefined && timer.ms !== ms)) continue
        timer.cancelled = true
        timer.fn()
      }
    },
    createPlatformWebSocket: () => FakeSocket as unknown as PlatformWebSocketConstructor
  }
}

function target(overrides: Partial<TradeStreamTarget> = {}): TradeStreamTarget {
  return {
    key: 'binance-primary:spot', connectionId: 'binance-primary', exchangeId: 'binance',
    accountScope: 'spot', marketKind: 'spot', websocketBaseUrl: 'wss://stream.example/ws',
    backoffMs: [10, 20],
    createListenKey: vi.fn(async () => 'listen-key-1'),
    parseSignals: (raw) => {
      const record = raw as { e?: string; s?: string } | null
      if (record?.e === 'listenKeyExpired') return { listenKeyExpired: true, symbols: [] }
      if (record?.e === 'executionReport' && typeof record.s === 'string') {
        return { listenKeyExpired: false, symbols: [{ symbol: record.s, marketKind: 'spot' }] }
      }
      return { listenKeyExpired: false, symbols: [] }
    },
    ...overrides
  }
}

describe('用户数据流管理（B3-3b）', () => {
  it('开流用平台 WebSocket + listenKey；收到品种信号补活跃集合并防抖触发 REST 增量；会话过期后重连', async () => {
    FakeSocket.instances = []
    const scheduler = harness()
    const sync = vi.fn(async () => undefined)
    const onSymbols = vi.fn()
    const manager = createTradeStreamManager({
      createPlatformWebSocket: scheduler.createPlatformWebSocket(),
      sync, onSymbols,
      schedule: (fn, ms) => { const timer = { fn, ms, cancelled: false }; scheduler.timers.push(timer); return timer },
      cancel: (handle) => { (handle as Timer).cancelled = true }
    })
    manager.reconcile([target()])
    await scheduler.flush()
    expect(FakeSocket.instances).toHaveLength(1)
    expect(FakeSocket.instances[0]?.url).toBe('wss://stream.example/ws/listen-key-1')
    expect(manager.snapshot()).toEqual([{ key: 'binance-primary:spot', state: 'connecting', attempts: 0 }])
    FakeSocket.instances[0]!.open()
    expect(manager.snapshot()[0]?.state).toBe('live')
    FakeSocket.instances[0]!.message({ e: 'executionReport', s: 'BTCUSDT' })
    expect(onSymbols).toHaveBeenCalledWith('binance-primary', 'spot', ['BTCUSDT'])
    expect(scheduler.timers.some((timer) => timer.ms === 300)).toBe(true)
    scheduler.runTimers(300)
    expect(sync).toHaveBeenCalledWith('binance-primary')
    expect(FakeSocket.instances[0]?.closed).toBe(false)

    FakeSocket.instances[0]!.message({ e: 'listenKeyExpired' })
    expect(FakeSocket.instances[0]?.closed).toBe(true)
    expect(manager.snapshot()[0]?.state).toBe('reconnecting')
    expect(scheduler.timers.some((timer) => timer.ms === 10 && !timer.cancelled)).toBe(true)
  })

  it('断线按 backoff 有限重连；用尽后标 blocked 并 REST 增量降级，不再无限重试', async () => {
    FakeSocket.instances = []
    const scheduler = harness()
    const sync = vi.fn(async () => undefined)
    const createListenKey = vi.fn(async () => 'key')
    const manager = createTradeStreamManager({
      createPlatformWebSocket: scheduler.createPlatformWebSocket(),
      sync, onSymbols: () => undefined,
      schedule: (fn, ms) => { const timer = { fn, ms, cancelled: false }; scheduler.timers.push(timer); return timer },
      cancel: (handle) => { (handle as Timer).cancelled = true }
    })
    manager.reconcile([target({ createListenKey })])
    await scheduler.flush()
    FakeSocket.instances[0]!.open()
    expect(manager.snapshot()[0]?.state).toBe('live')

    // 第一轮：断线 → 10ms 重连（新 listenKey）
    FakeSocket.instances[0]!.error()
    expect(manager.snapshot()[0]?.state).toBe('reconnecting')
    scheduler.runTimers(10)
    await scheduler.flush()
    expect(FakeSocket.instances).toHaveLength(2)
    expect(createListenKey).toHaveBeenCalledTimes(2)
    // 未等到 open 再断 → 20ms 重连（attempts 2）
    FakeSocket.instances[1]!.error()
    scheduler.runTimers(20)
    await scheduler.flush()
    expect(FakeSocket.instances).toHaveLength(3)
    expect(createListenKey).toHaveBeenCalledTimes(3)
    // 第三次失败：backoff 用尽 → blocked，立即 REST 增量降级
    FakeSocket.instances[2]!.error()
    expect(manager.snapshot()[0]).toMatchObject({ state: 'blocked', attempts: 3 })
    scheduler.runTimers(0)
    expect(sync).toHaveBeenCalledWith('binance-primary')
    // 不再排新的重连计时器
    expect(scheduler.timers.some((timer) => !timer.cancelled && timer.ms > 0)).toBe(false)
  })

  it('listenKey 续期：live 期间按间隔只续同一 key、不新建 socket；续期失败按 backoff 重连', async () => {
    FakeSocket.instances = []
    const scheduler = harness()
    const renew = vi.fn(async () => true)
    const onStatus = vi.fn()
    const manager = createTradeStreamManager({
      createPlatformWebSocket: scheduler.createPlatformWebSocket(),
      sync: async () => undefined, onSymbols: () => undefined, onStatus,
      schedule: (fn, ms) => { const timer = { fn, ms, cancelled: false }; scheduler.timers.push(timer); return timer },
      cancel: (handle) => { (handle as Timer).cancelled = true }
    })
    manager.reconcile([target({ renewListenKey: renew, renewIntervalMs: 1_000 })])
    await scheduler.flush()
    FakeSocket.instances[0]!.open()
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'live', lastErrorCode: null }))
    expect(scheduler.timers.some((timer) => timer.ms === 1_000 && !timer.cancelled)).toBe(true)

    scheduler.runTimers(1_000)
    await scheduler.flush()
    expect(renew).toHaveBeenCalledWith('listen-key-1')
    expect(FakeSocket.instances).toHaveLength(1)
    expect(FakeSocket.instances[0]?.closed).toBe(false)
    expect(manager.snapshot()[0]?.state).toBe('live')
    expect(scheduler.timers.some((timer) => timer.ms === 1_000 && !timer.cancelled)).toBe(true)

    renew.mockResolvedValueOnce(false)
    scheduler.runTimers(1_000)
    await scheduler.flush()
    expect(manager.snapshot()[0]?.state).toBe('reconnecting')
    expect(FakeSocket.instances[0]?.closed).toBe(true)
    expect(scheduler.timers.some((timer) => timer.ms === 10 && !timer.cancelled)).toBe(true)
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({
      status: 'reconnecting', lastErrorCode: 'listen-key-renew-failed'
    }))
  })

  it('无关可解析消息不触发防抖同步；状态迁移上报 connecting→live→disabled，并保留 listenKey 过期重连', async () => {
    FakeSocket.instances = []
    const scheduler = harness()
    const sync = vi.fn(async () => undefined)
    const onStatus = vi.fn()
    const manager = createTradeStreamManager({
      createPlatformWebSocket: scheduler.createPlatformWebSocket(),
      sync, onSymbols: () => undefined, onStatus,
      schedule: (fn, ms) => { const timer = { fn, ms, cancelled: false }; scheduler.timers.push(timer); return timer },
      cancel: (handle) => { (handle as Timer).cancelled = true }
    })
    manager.reconcile([target()])
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'connecting', lastErrorCode: null }))
    await scheduler.flush()
    FakeSocket.instances[0]!.open()
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'live', lastErrorCode: null }))
    FakeSocket.instances[0]!.message({ e: 'accountUpdate' })
    expect(scheduler.timers.some((timer) => timer.ms === 300)).toBe(false)
    expect(sync).not.toHaveBeenCalled()
    manager.reconcile([])
    expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'disabled', lastErrorCode: null }))
  })

  it('目标被移除/停用/交易同步关闭或 realtime 改走时关闭 socket、清计时器、不再重试', async () => {
    FakeSocket.instances = []
    const scheduler = harness()
    const manager = createTradeStreamManager({
      createPlatformWebSocket: scheduler.createPlatformWebSocket(),
      sync: async () => undefined, onSymbols: () => undefined,
      schedule: (fn, ms) => { const timer = { fn, ms, cancelled: false }; scheduler.timers.push(timer); return timer },
      cancel: (handle) => { (handle as Timer).cancelled = true }
    })
    manager.reconcile([target()])
    await scheduler.flush()
    FakeSocket.instances[0]!.open()
    FakeSocket.instances[0]!.message({ e: 'executionReport', s: 'BTCUSDT' })
    manager.reconcile([])
    expect(FakeSocket.instances[0]?.closed).toBe(true)
    expect(manager.snapshot()).toEqual([])
    expect(scheduler.timers.every((timer) => timer.cancelled)).toBe(true)
    FakeSocket.instances[0]!.error()
    expect(manager.snapshot()).toEqual([])
  })
})
