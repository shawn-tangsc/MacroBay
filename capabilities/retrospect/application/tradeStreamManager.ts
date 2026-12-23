/**
 * 交易用户数据流管理（B3-3b）：
 * - 只通过平台注入的 `PlatformWebSocketConstructor` 开流，不直接 new WebSocket / 不引 ws；
 * - 每个连接/账户范围一档；listenKey 由适配器声明只读会话端点创建，密钥不进 URL 日志；
 * - live 期间按适配器 renewIntervalMs 只续同一 listenKey（PUT 只读会话端点），不重建 socket；
 * - 断线/失败/续期失败按适配器 backoff 有限重试；用尽后退避到 REST 增量降级（stream-disconnected），不无限重试；
 * - 流事件只作信号（会话过期/新标的/触发同步），成交事实仍由 REST 去重入库；
 * - 每次状态迁移经 onStatus 交由服务落 health/读口（不只有内存/日志）；
 * - 停用/清凭证/交易同步关闭/切走 realtime 时由 reconcile 目标集合移除并关闭连接。
 */
import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'
import type { StreamSignal } from '../contracts/tradeParsing'

export type TradeStreamTarget = Readonly<{
  key: string
  connectionId: string
  exchangeId: string
  accountScope: string
  marketKind: 'spot' | 'derivative'
  websocketBaseUrl: string
  backoffMs: readonly number[]
  createListenKey: () => Promise<string | null>
  /** 对同一 listenKey 续期（只读会话端点）；缺省不续期。 */
  renewListenKey?: (listenKey: string) => Promise<boolean>
  renewIntervalMs?: number
  parseSignals: (raw: unknown) => StreamSignal
}>

export type TradeStreamState = 'connecting' | 'live' | 'reconnecting' | 'blocked' | 'closed'
export type StreamReportedStatus = 'disabled' | 'connecting' | 'live' | 'reconnecting' | 'blocked'

/** blocked 后的单个恢复探针间隔（与适配器 backoffMs 分开的常量单点）；同一 channel 同时只有一个探针。 */
export const RECOVERY_INTERVAL_MS = 5 * 60_000

export type StreamStatusEvent = Readonly<{
  connectionId: string
  exchangeId: string
  accountScope: string
  marketKind: 'spot' | 'derivative'
  status: StreamReportedStatus
  lastErrorCode: string | null
}>

export type TradeStreamManagerDeps = Readonly<{
  createPlatformWebSocket: PlatformWebSocketConstructor
  sync: (connectionId: string) => Promise<void>
  onSymbols: (connectionId: string, marketKind: 'spot' | 'derivative', symbols: readonly string[]) => void
  /** 状态迁移回调（服务据此落 health 读口）。 */
  onStatus?: (event: StreamStatusEvent) => void
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  /** 注入便于测试的计时器；缺省 setTimeout/clearTimeout。 */
  schedule?: (fn: () => void, ms: number) => unknown
  cancel?: (handle: unknown) => void
  debounceMs?: number
}>

type Channel = {
  target: TradeStreamTarget
  state: TradeStreamState
  socket: { close: () => void; onopen: unknown; onclose: unknown; onerror: unknown; onmessage: unknown } | null
  retryTimer: unknown
  syncTimer: unknown
  renewTimer: unknown
  probeTimer: unknown
  listenKey: string | null
  reportedStatus: StreamReportedStatus | null
  reportedError: string | null
  attempts: number
  disposed: boolean
  generation: number
}

export type TradeStreamManager = Readonly<{
  reconcile: (targets: readonly TradeStreamTarget[]) => void
  snapshot: () => readonly Readonly<{ key: string; state: TradeStreamState; attempts: number }>[]
  dispose: () => void
}>

export function createTradeStreamManager(deps: TradeStreamManagerDeps): TradeStreamManager {
  const schedule = deps.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancel = deps.cancel ?? ((handle: unknown) => { clearTimeout(handle as ReturnType<typeof setTimeout>) })
  const debounceMs = deps.debounceMs ?? 300
  const channels = new Map<string, Channel>()

  const clearTimers = (channel: Channel): void => {
    if (channel.retryTimer !== null) { cancel(channel.retryTimer); channel.retryTimer = null }
    if (channel.syncTimer !== null) { cancel(channel.syncTimer); channel.syncTimer = null }
    if (channel.renewTimer !== null) { cancel(channel.renewTimer); channel.renewTimer = null }
    if (channel.probeTimer !== null) { cancel(channel.probeTimer); channel.probeTimer = null }
  }

  const scheduleRecoveryProbe = (channel: Channel): void => {
    if (channel.disposed || channel.probeTimer !== null) return
    channel.probeTimer = schedule(() => {
      channel.probeTimer = null
      if (channel.disposed || channel.state !== 'blocked') return
      channel.attempts = 0
      void openChannel(channel, true)
    }, RECOVERY_INTERVAL_MS)
  }

  const report = (channel: Channel, status: StreamReportedStatus, errorCode: string | null = null): void => {
    if (channel.reportedStatus === status && channel.reportedError === errorCode) return
    channel.reportedStatus = status
    channel.reportedError = errorCode
    deps.onStatus?.({
      connectionId: channel.target.connectionId,
      exchangeId: channel.target.exchangeId,
      accountScope: channel.target.accountScope,
      marketKind: channel.target.marketKind,
      status,
      lastErrorCode: errorCode
    })
  }

  const detachSocket = (channel: Channel): void => {
    const socket = channel.socket
    if (socket === null) return
    socket.onopen = null; socket.onclose = null; socket.onerror = null; socket.onmessage = null
    channel.socket = null
    try { socket.close() } catch { /* already closed */ }
  }

  const stopChannel = (channel: Channel, reportDisabled = true): void => {
    channel.disposed = true
    channel.generation += 1
    channel.state = 'closed'
    channel.listenKey = null
    clearTimers(channel)
    detachSocket(channel)
    if (reportDisabled) report(channel, 'disabled', null)
  }

  const triggerSync = (channel: Channel, delay: number): void => {
    if (channel.disposed) return
    if (channel.syncTimer !== null) cancel(channel.syncTimer)
    channel.syncTimer = schedule(() => {
      channel.syncTimer = null
      if (channel.disposed) return
      void deps.sync(channel.target.connectionId).catch(() => {
        deps.log?.('warn', 'retrospect.stream.sync-failed', {
          connectionId: channel.target.connectionId, accountScope: channel.target.accountScope
        })
      })
    }, delay)
  }

  const handleDisconnect = (channel: Channel, reason: string): void => {
    if (channel.disposed || channel.state === 'closed') return
    const attempt = channel.attempts
    channel.attempts += 1
    channel.generation += 1
    clearTimers(channel)
    detachSocket(channel)
    const delay = channel.target.backoffMs[attempt]
    if (delay === undefined) {
      // 有限退避用尽：标 stream-disconnected，降级 REST 增量，不无限重试。
      channel.state = 'blocked'
      report(channel, 'blocked', reason)
      deps.log?.('warn', 'retrospect.stream.disconnected', {
        connectionId: channel.target.connectionId, accountScope: channel.target.accountScope, reason
      })
      triggerSync(channel, 0)
      scheduleRecoveryProbe(channel)
      return
    }
    channel.state = 'reconnecting'
    report(channel, 'reconnecting', reason)
    deps.log?.('warn', 'retrospect.stream.reconnecting', {
      connectionId: channel.target.connectionId, accountScope: channel.target.accountScope,
      attempt: attempt + 1, delayMs: delay, reason
    })
    channel.retryTimer = schedule(() => {
      channel.retryTimer = null
      if (channel.disposed || channel.state === 'closed') return
      void openChannel(channel)
    }, delay)
  }

  const scheduleRenewal = (channel: Channel, generation: number): void => {
    const renew = channel.target.renewListenKey
    const interval = channel.target.renewIntervalMs
    if (renew === undefined || interval === undefined || interval <= 0) return
    if (channel.renewTimer !== null) cancel(channel.renewTimer)
    channel.renewTimer = schedule(() => {
      channel.renewTimer = null
      if (channel.disposed || channel.generation !== generation || channel.state !== 'live') return
      const listenKey = channel.listenKey
      if (listenKey === null) return
      const fail = (): void => {
        if (channel.disposed || channel.generation !== generation || channel.state !== 'live') return
        handleDisconnect(channel, 'listen-key-renew-failed')
      }
      void Promise.resolve(renew(listenKey)).then((ok) => {
        if (channel.disposed || channel.generation !== generation || channel.state !== 'live') return
        if (!ok) { fail(); return }
        scheduleRenewal(channel, generation)
      }).catch(fail)
    }, interval)
  }

  const attach = (channel: Channel, key: string, generation: number): void => {
    if (channel.disposed || channel.generation !== generation) return
    let socket
    try {
      socket = new deps.createPlatformWebSocket(`${channel.target.websocketBaseUrl}/${encodeURIComponent(key)}`)
    } catch {
      handleDisconnect(channel, 'open-failed')
      return
    }
    channel.socket = socket as unknown as Channel['socket']
    channel.listenKey = key
    channel.state = 'connecting'
    report(channel, 'connecting', null)
    socket.onopen = () => {
      if (channel.disposed || channel.generation !== generation || channel.socket !== socket) return
      channel.state = 'live'
      channel.attempts = 0
      report(channel, 'live', null)
      scheduleRenewal(channel, generation)
      deps.log?.('info', 'retrospect.stream.live', {
        connectionId: channel.target.connectionId, accountScope: channel.target.accountScope
      })
    }
    socket.onerror = () => {
      if (channel.socket === socket) handleDisconnect(channel, 'socket-error')
    }
    socket.onclose = () => {
      if (channel.socket === socket) handleDisconnect(channel, 'socket-closed')
    }
    socket.onmessage = (event: { data?: unknown }) => {
      if (channel.disposed || channel.generation !== generation || channel.socket !== socket) return
      const rawData = event.data
      let text: string
      if (typeof rawData === 'string') text = rawData
      else if (rawData instanceof Uint8Array) text = Buffer.from(rawData).toString('utf8')
      else return
      let parsed: unknown
      try { parsed = JSON.parse(text) } catch { return }
      let signal: StreamSignal
      try {
        signal = channel.target.parseSignals(parsed)
      } catch {
        return
      }
      if (signal.listenKeyExpired) {
        handleDisconnect(channel, 'listen-key-expired')
        return
      }
      // 只有出现品种信号时才补活跃集合与触发防抖 REST；无关可解析消息不触发同步。
      if (signal.symbols.length > 0) {
        const spot = signal.symbols.filter((item) => item.marketKind === 'spot').map((item) => item.symbol)
        const derivative = signal.symbols.filter((item) => item.marketKind === 'derivative').map((item) => item.symbol)
        if (spot.length > 0) deps.onSymbols(channel.target.connectionId, 'spot', spot)
        if (derivative.length > 0) deps.onSymbols(channel.target.connectionId, 'derivative', derivative)
        triggerSync(channel, debounceMs)
      }
    }
  }

  const openChannel = async (channel: Channel, recovery = false): Promise<void> => {
    if (channel.disposed) return
    channel.state = 'connecting'
    report(channel, 'connecting', null)
    const generation = channel.generation
    let listenKey: string | null = null
    try {
      listenKey = await channel.target.createListenKey()
    } catch {
      listenKey = null
    }
    if (channel.disposed || channel.generation !== generation) return
    if (listenKey === null || listenKey === '') {
      if (recovery) {
        // 恢复探针只给一次机会：仍失败就回 blocked，并在 5 分钟后排下一个单探针。
        channel.state = 'blocked'
        report(channel, 'blocked', 'listen-key-unavailable')
        deps.log?.('warn', 'retrospect.stream.blocked', {
          connectionId: channel.target.connectionId, accountScope: channel.target.accountScope,
          reason: 'listen-key-unavailable'
        })
        scheduleRecoveryProbe(channel)
        return
      }
      handleDisconnect(channel, 'listen-key-unavailable')
      return
    }
    attach(channel, listenKey, generation)
  }

  const startChannel = (target: TradeStreamTarget): void => {
    const channel: Channel = {
      target, state: 'connecting', socket: null, retryTimer: null, syncTimer: null, renewTimer: null, probeTimer: null,
      listenKey: null, reportedStatus: null, reportedError: null,
      attempts: 0, disposed: false, generation: 0
    }
    channels.set(target.key, channel)
    report(channel, 'connecting', null)
    void openChannel(channel)
  }

  const reconcile = (targets: readonly TradeStreamTarget[]): void => {
    const desired = new Map(targets.map((target) => [target.key, target]))
    for (const [key, channel] of [...channels]) {
      const target = desired.get(key)
      if (target === undefined) {
        stopChannel(channel)
        channels.delete(key)
        continue
      }
      // 配置变更后，阻塞的连接重新给一轮有限重试（不先报 disabled，直接转 connecting）。
      if (channel.state === 'blocked') {
        stopChannel(channel, false)
        channels.delete(key)
      }
    }
    for (const target of desired.values()) {
      if (channels.has(target.key)) continue
      startChannel(target)
    }
  }

  return Object.freeze({
    reconcile,
    snapshot: () => [...channels.values()].map((channel) => ({
      key: channel.target.key, state: channel.state, attempts: channel.attempts
    })),
    dispose: () => {
      for (const channel of channels.values()) stopChannel(channel)
      channels.clear()
    }
  })
}
