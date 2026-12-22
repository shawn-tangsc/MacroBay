import { afterEach, describe, expect, it, vi } from 'vitest'

import type { createBinanceCrossAssetStream } from '@capabilities/market-watch'
import { createCrossAssetRuntime } from '@capabilities/market-watch'
import { crossAssetPolicy } from '@capabilities/market-watch/browser'
import { CrossAssetClientError } from '@capabilities/market-watch'

/**
 * 采集停摆两小时（2026-12-12）：**没有报错，也没有日志**，只表现成「K 线不涨、行数在减」。
 *
 * 两个出口都能造成这种无声停摆：`launch()` 的 `pending` 闸被一轮永不结算的操作占住；
 * 或者一个品种都没准入时静默 `stop()`。这一组钉两件事——**停摆要留具名日志（3 分钟探针）**，
 * **卡死的在飞操作要在两倍请求超时后被中止并重起（看门狗）**。
 */
const now = Date.parse('2026-12-12T06:00:00.000Z')
const missing = () => ({ proxy: { state: 'missing' as const }, btc: { state: 'missing' as const }, eth: { state: 'missing' as const } })
const bar = { symbol: 'BTCUSDT' as const, barOpenMs: now - 300_000, barEndMs: now, open: '100', high: '101', low: '99', close: '100', volume: '1' }
type Stream = ReturnType<typeof createBinanceCrossAssetStream>

function streamOf(): Stream {
  return {
    close: vi.fn(),
    takeClosed: vi.fn(() => []),
    observeKlines: vi.fn(() => () => undefined),
    snapshot: () => ({ state: 'connected' as const, quotes: missing(), quoteCount: 0, formingCount: 0, closedCount: 0 })
  } as unknown as Stream
}

function build(input: Readonly<{
  fetchMetadata: ReturnType<typeof vi.fn>
  append?: ReturnType<typeof vi.fn>
  logs: string[]
}>) {
  return createCrossAssetRuntime({
    now: () => Date.now(),
    readEnabled: async () => true,
    client: { fetchMetadata: input.fetchMetadata, fetchClosedBars: vi.fn(async () => [bar]) } as never,
    store: { append: (input.append ?? vi.fn(() => ({ state: 'updated' as const }))) as never, queryAt: vi.fn(() => []) },
    createStream: vi.fn(() => streamOf()) as never,
    log: line => input.logs.push(`${line.level}:${line.message}:${JSON.stringify(line.metadata ?? {})}`)
  })
}

/** 运行时内部有基于定时器的等待：先把 `acquire()` 起起来、推进定时器，再等它结算。 */
async function acquire(runtime: ReturnType<typeof createCrossAssetRuntime>): Promise<void> {
  const started = runtime.acquire()
  await vi.advanceTimersByTimeAsync(0)
  await started
}

describe('采集停摆：探针与看门狗', () => {
  afterEach(() => { vi.useRealTimers() })

  it('在飞操作超过两倍请求超时：中止这一轮、放开闸、重起一轮，并留具名日志', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const logs: string[] = []
    const fetchMetadata = vi.fn()
      .mockImplementation(() => new Promise<never>(() => undefined))
    const runtime = build({ fetchMetadata, logs })
    try {
      await acquire(runtime)
      expect(fetchMetadata).toHaveBeenCalledTimes(1)
      // 只过了一个请求超时：算「慢」，不算「卡死」，不许重起。
      vi.setSystemTime(now + crossAssetPolicy.timeoutMs)
      await acquire(runtime)
      expect(fetchMetadata).toHaveBeenCalledTimes(1)
      // 超过两倍：看门狗中止并重起一轮。
      vi.setSystemTime(now + crossAssetPolicy.timeoutMs * 2 + 1_000)
      await acquire(runtime)
      await vi.advanceTimersByTimeAsync(0)
      expect(logs.some(line => line.includes('inflight operation stalled') && line.includes('MI_CROSS_ASSET_WATCHDOG'))).toBe(true)
      // 重起的那一轮又被同一个「永不应答」的桩拦住：这里只钉「闸被放开、下一轮真的起了」。
      expect(fetchMetadata).toHaveBeenCalledTimes(2)
    } finally {
      // this round 的桩永不结算，`dispose()` 会等它；这条用例只验「闸被放开」，所以不等收尾。
      void runtime.dispose()
    }
  })

  /**
   * 判据改了（Chief 2026-12-13）：按「该收的 bar 没到」判，不按固定毫秒。
   *
   * 这根 bar 开在 `now-5m`，所以下一根该收的时刻是 `now+5m`；晚 90 秒以内都算正常抖动。
   */
  it('该收的 bar 真没到：打一行 MI_CROSS_ASSET_STALLED，带 lastBarOpen / expectedClose / lateByMs', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const logs: string[] = []
    // 第一次写成功；之后 store 回报 unchanged，于是没有新写入、也没有报错——正是无声停摆的形状。
    const append = vi.fn()
      .mockImplementationOnce(() => ({ state: 'updated' as const }))
      .mockImplementation(() => ({ state: 'unchanged' as const }))
    const runtime = build({ fetchMetadata: vi.fn(async () => [{ asset: 'btc', state: 'admitted', priceDecimals: 1 }]), append, logs })
    try {
      await acquire(runtime)
      await vi.advanceTimersByTimeAsync(0)
      expect(logs.some(line => line.includes('MI_CROSS_ASSET_STALLED'))).toBe(false)
      // 下一根该收的时刻是 now+5m：现在才过了 3 分 5 秒，只晚了负值——不是停摆。
      vi.setSystemTime(now + 3 * 60_000 + 5_000)
      await acquire(runtime)
      expect(logs.some(line => line.includes('MI_CROSS_ASSET_STALLED'))).toBe(false)
      // 过了该收时刻 90 秒多一点：这才算停摆。
      vi.setSystemTime(now + 5 * 60_000 + 91_000)
      await acquire(runtime)
      const lines = logs.filter(line => line.includes('MI_CROSS_ASSET_STALLED'))
      expect(lines).toHaveLength(1)
      for (const field of ['"state"', '"pending"', '"stream"', '"admittedAssets"', '"lastSuccessfulWriteAt"',
        '"lastBarOpen"', '"expectedClose"', '"lateByMs"']) expect(lines[0]).toContain(field)
      // 不刷屏：一分钟后再看还是那一条（5 分钟节流）。
      vi.setSystemTime(now + 5 * 60_000 + 120_000)
      await acquire(runtime)
      expect(logs.filter(line => line.includes('MI_CROSS_ASSET_STALLED'))).toHaveLength(1)
    } finally { await runtime.dispose() }
  })

  /**
   * 2026-12-14 真机：重启后 WS 一次没连上、日志零条。封禁这条路径原来是「一票否决且无声」——
   * `if (!banned) scheduleReconnect()`，封一次就锁死到下次进程启动。
   * 现在：封禁留痕（带重试时刻），窗口过后自动解除并再试。
   */
  it('被封禁：留痕，并在封禁窗口过后自动重连', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const logs: string[] = []
    const fetchMetadata = vi.fn(async () => { throw new CrossAssetClientError('request-banned') })
    const runtime = build({ fetchMetadata, logs })
    try {
      await acquire(runtime)
      await vi.advanceTimersByTimeAsync(0)
      expect(logs.some(line => line.includes('MI_CROSS_ASSET_BANNED'))).toBe(true)
      // 封禁窗口内：不再重连，也要说明「为什么这次不排」。
      vi.setSystemTime(now + crossAssetPolicy.reconnect.bannedRetryMs + 1_000)
      await acquire(runtime)
      await vi.advanceTimersByTimeAsync(0)
      expect(logs.some(line => line.includes('MI_CROSS_ASSET_BANNED_RETRY'))).toBe(true)
    } finally { void runtime.dispose() }
  })

  it('一个品种都没准入：留一行日志，不静默停', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const logs: string[] = []
    const runtime = build({ fetchMetadata: vi.fn(async () => []), logs })
    try {
      await acquire(runtime)
      await vi.advanceTimersByTimeAsync(0)
      expect(logs.some(line => line.includes('no admitted instruments'))).toBe(true)
    } finally { await runtime.dispose() }
  })
})
