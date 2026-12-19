import { CrossAssetClientError, type BinanceAsset, type createBinanceCrossAssetClient, type ClosedBar } from './binanceCrossAssetClient'
import type { createBinanceCrossAssetStream } from './binanceCrossAssetStream'
import { createCrossAssetLeaseStore } from './crossAssetLeaseStore'
import { crossAssetPolicy, type CrossAssetRow } from './crossAssetPolicy'
import { crossAssetStoragePolicy } from './crossAssetStore'
import { createCrossAssetBackfill } from './crossAssetBackfill'
import { createCrossAssetInterfaceTest } from './crossAssetInterfaceTest'

type Stream = ReturnType<typeof createBinanceCrossAssetStream>
/** A row's live trade. Quoted by row, not by Binance contract: the panel and the contract are row-keyed. */
type RowQuote = { state: 'live' | 'stale'; price: string; tradedAtMs: number; receivedAtMs: number } | { state: 'missing' }
type State = 'disabled' | 'connecting' | 'live' | 'stale' | 'limited' | 'unavailable'
type Store = {
  append: (input: { bars: readonly ClosedBar[]; observedAtMs: number; origin: 'rest' | 'ws' }) => { state: string }
  queryAt: (input: { symbol: ClosedBar['symbol']; fromMs: number; toMs: number; asOfMs: number }) => readonly ClosedBar[]
}

/**
 * 停摆探针的判据（Chief 2026-12-13 改判）：按「该收的 bar 没到」，**不按固定毫秒**。
 *
 * 旧判据是「超过 3 分钟没有新写入」——比 5 分钟一拍的节拍还短，而检查又固定落在每根写完后第 3 分钟，
 * 于是一轮必报一条：2026-12-13 那 44 条 `MI_CROSS_ASSET_STALLED` 全是这个相位造成的假警
 * （BTC 的 5 分钟 K 一根不缺，`stream:true`、`pending:false`）。
 *
 * 新判据：期望时刻 = 最近一根已写入 bar 的下一次收盘（`lastBarOpen + 2×interval`）；
 * 只有「现在 > 期望时刻 + 余量」才算停摆，并把 `lateByMs` 说清楚——是晚了几秒，还是真缺了一根。
 */
export const crossAssetStallProbePolicy = Object.freeze({
  /** 该收的 bar 晚到多久才算停摆：给正常抖动留的余量。 */
  graceMs: 90_000,
  /** 真停摆时也不刷屏：同一段停摆最多每 5 分钟一行（与旧口径一致）。 */
  repeatMs: 5 * 60_000
})

/** 最近一根已写入 bar 之后，下一根「该收」的时刻：它自己的收盘，再加一根的收盘。 */
export function crossAssetExpectedCloseMs(lastBarOpenMs: number, intervalMs: number): number {
  return lastBarOpenMs + 2 * intervalMs
}

/**
 * 这一拍要不要报停摆：`undefined` 表示「还没到点」或「刚到点但在余量内」——都不是停摆。
 *
 * 纯函数，判据只在这里：阈值改错（例如退回固定毫秒）、期望时刻算错一拍，都由它的用例先红。
 */
export function crossAssetStallOf(input: Readonly<{
  nowMs: number
  lastBarOpenMs: number
  intervalMs: number
  graceMs?: number
}>): Readonly<{ expectedCloseMs: number; lateByMs: number }> | undefined {
  const expectedCloseMs = crossAssetExpectedCloseMs(input.lastBarOpenMs, input.intervalMs)
  const lateByMs = input.nowMs - expectedCloseMs
  return lateByMs > (input.graceMs ?? crossAssetStallProbePolicy.graceMs) ? Object.freeze({ expectedCloseMs, lateByMs }) : undefined
}

export function createCrossAssetRuntime(deps: {
  now: () => number; readEnabled: () => Promise<boolean>
  client: Pick<ReturnType<typeof createBinanceCrossAssetClient>, 'fetchMetadata' | 'fetchClosedBars'>
  store: Store; createStream: (onState: (state: ReturnType<Stream['snapshot']>['state']) => void) => Stream
  /** 失败要留痕：静默退回「没人看就停」正是这次要修的坑。 */
  log?: (line: Readonly<{ level: 'info' | 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
}) {
  const leases = createCrossAssetLeaseStore(deps)
  const backfill = createCrossAssetBackfill(deps)
  let state: State = 'connecting'
  let enabled = false
  let disposed = false
  /** 服务侧自己持有的那一份租约：模块启用即持有、停用即释放（与面板租约并存，但只有一份轮询）。 */
  let moduleLeaseId: string | undefined
  /** 监督定时器：每 profileCheckMs 读一次启用态并续租；采集本身仍由 enabled + 租约 + 单飞决定。 */
  let supervisor: ReturnType<typeof setInterval> | undefined
  /** 只有被 `start()` 监督起来之后才持有服务侧租约：没被装配的实例保持旧行为（读者租约驱动）。 */
  let supervising = false
  let generation = 0
  let stream: Stream | undefined
  let controller: AbortController | undefined
  let pending: Promise<void> | undefined
  /** 这一轮在飞的操作是什么时候起的：看门狗靠它判「卡住」而不是「慢」。 */
  let pendingSinceMs: number | null = null
  /**
   * 在飞操作多久没结算就算卡死。取请求超时的两倍：单次请求本来最多 15 秒，两倍还没回来，
   * 就不是网络慢，是这一轮再也回不来了（abort 不被底层兑现时正是这样）。
   */
  const stallWatchdogMs = crossAssetPolicy.timeoutMs * 2
  let lastStallLoggedAt = -Infinity
  let timer: ReturnType<typeof setInterval> | undefined
  let checking = false
  let limitedUntil = 0
  let banned = false
  /** 封禁的解除时刻：到点后自动清掉 `banned`，让重连重新有机会。 */
  let bannedRetryAt = 0
  let storageBlocked: 'limited' | 'unavailable' | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectAttempt = 0
  let connectedAt = 0
  let testController: AbortController | undefined
  let testSocket: Stream | undefined
  let lastRepairAt = -Infinity
  let priceDecimals: Partial<Record<BinanceAsset, number>> = {}
  let admittedAssets: BinanceAsset[] = []
  let lastSuccessfulWriteAt: number | null = null
  /**
   * 最近一根**已写入** bar 的开盘时刻：停摆探针按它算「下一根该收的是哪一根」。
   *
   * 不用写入时刻判：写入时刻受轮询相位影响（每根落库都可能在收盘后几十秒到几分钟之间），
   * 按它判就会把正常的相位差当成停摆。
   */
  let lastPersistedBarOpenMs: number | null = null
  let closedBacklogPeak = 0
  const maintenanceNextByAsset = new Map<BinanceAsset, number>()
  let maintenancePending = false

  function persist(bars: readonly ClosedBar[], origin: 'rest' | 'ws'): boolean {
    if (origin === 'ws') closedBacklogPeak = Math.max(closedBacklogPeak, bars.length)
    bars = bars.filter(bar => admittedAssets.some(asset => crossAssetPolicy.binanceAssets[asset] === bar.symbol))
    for (let index = 0; index < bars.length; index += crossAssetStoragePolicy.batchLimit) {
      const result = deps.store.append({ bars: bars.slice(index, index + crossAssetStoragePolicy.batchLimit), observedAtMs: deps.now(), origin })
      if (result.state !== 'updated' && result.state !== 'unchanged') {
        state = result.state === 'limited' ? 'limited' : 'unavailable'
        storageBlocked = state
        stop(false)
        return false
      }
      if (result.state === 'updated') lastSuccessfulWriteAt = deps.now()
      // 写入成功与否都记「这根 bar 已在库里」：探针问的是「该收的 bar 到了没有」，不是「这拍有没有写」。
      for (const bar of bars.slice(index, index + crossAssetStoragePolicy.batchLimit)) {
        if (lastPersistedBarOpenMs === null || bar.barOpenMs > lastPersistedBarOpenMs) lastPersistedBarOpenMs = bar.barOpenMs
      }
    }
    return true
  }

  function stop(drain = true) {
    generation++
    controller?.abort(); controller = undefined
    if (stream) {
      const closed = stream.takeClosed()
      stream.close(); stream = undefined
      if (drain && !storageBlocked && closed.length) persist(closed, 'ws')
    }
    if (timer) clearInterval(timer)
    timer = undefined
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }

  /** 为什么这一拍不排重连：把条件名字打出来，别再出现「一次没连上、一条日志都没有」。 */
  function reconnectBlockedReason(): string | undefined {
    if (disposed) return 'disposed'
    if (!enabled) return 'disabled'
    if (!leases.count()) return 'no-lease'
    if (reconnectTimer) return 'already-scheduled'
    if (storageBlocked) return `storage-${storageBlocked}`
    return undefined
  }

  function scheduleReconnect(trigger: 'stream-state' | 'error' | 'restart') {
    const blocked = reconnectBlockedReason()
    if (blocked !== undefined) {
      deps.log?.({ level: 'info', message: 'cross-asset: reconnect not scheduled', metadata: {
        marker: 'MI_CROSS_ASSET_RECONNECT_BLOCKED', reason: blocked, trigger, state,
        pending: pending !== undefined, stream: stream !== undefined, banned, admitted: admittedAssets.length } })
      return
    }
    const delays = crossAssetPolicy.reconnect.delaysMs
    const delay = delays[Math.min(reconnectAttempt++, delays.length - 1)]
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      deps.log?.({ level: 'info', message: 'cross-asset: reconnect attempt', metadata: {
        marker: 'MI_CROSS_ASSET_RECONNECT_ATTEMPT', attempt: reconnectAttempt, state,
        stream: stream !== undefined, banned, admitted: admittedAssets.length } })
      void reconcile().then(() => launch())
    }, Math.max(limitedUntil - deps.now(), delay * (1 + Math.random() * crossAssetPolicy.reconnect.jitterRatio)))
  }

  function launch(repair = false) {
    if (pending || testController || reconnectTimer || disposed || !enabled || !leases.count() || banned || storageBlocked || deps.now() < limitedUntil) return
    const currentGeneration = generation
    controller = new AbortController()
    const signal = controller.signal
    const current = () => !disposed && enabled && leases.count() > 0 && currentGeneration === generation && !signal.aborted
    const operation = (async () => {
      try {
        const admitted = await deps.client.fetchMetadata({ signal })
        if (!current()) return
        priceDecimals = Object.fromEntries(admitted.filter(asset => asset.state === 'admitted').map(asset => [asset.asset, asset.priceDecimals]))
        admittedAssets = admitted.filter(asset => asset.state === 'admitted').map(asset => asset.asset)
        if (!admittedAssets.length) {
          // 静默停采也是停采：一个品种都没准入时必须留一行，否则事后只能看到「K 线停了」。
          deps.log?.({ level: 'warn', message: 'cross-asset: no admitted instruments', metadata: { state } })
          stop(); state = 'unavailable'; return
        }
        if (!stream) {
          connectedAt = deps.now()
          stream = deps.createStream(next => {
          if (!current()) return
          if (next === 'connected' && !pending) state = 'live'
          if (next === 'disconnected' || next === 'overflow') {
            if (deps.now() - connectedAt >= crossAssetPolicy.reconnect.stableResetMs) reconnectAttempt = 0
            stop(); state = 'stale'
            scheduleReconnect('stream-state')
          }
          })
        }
        state = 'connecting'
        const endMs = Math.floor(deps.now() / crossAssetPolicy.intervalMs) * crossAssetPolicy.intervalMs
        for (const asset of admittedAssets) {
          if (repair) {
            const bars = await deps.client.fetchClosedBars({ asset, endMs, limit: crossAssetPolicy.repair.trailingBars }, { signal })
            if (!current() || !persist(bars, 'rest')) return
            continue
          }
          for await (const bars of backfill.collect({ asset, endMs, asOfMs: deps.now() }, { signal })) {
            if (!current()) return
            if (!persist(bars, 'rest')) return
          }
        }
        if (current() && stream) {
          if (!persist(stream.takeClosed(), 'ws')) return
          state = stream.snapshot().state === 'connected' ? 'live' : 'stale'
        }
      } catch (error) {
        if (!current()) return
        if (error instanceof CrossAssetClientError && error.code === 'rate-limited') {
          limitedUntil = deps.now() + (error.retryAfterMs ?? crossAssetPolicy.http.retryFallbackMs); state = 'limited'
        } else if (error instanceof CrossAssetClientError && error.code === 'request-banned') {
          /**
           * 封禁**不许把重连永久掐死**（2026-12-14 真机：重启后一次没连上、日志零条）。
           * 启动瞬间代理还没就绪时，直连币安会被判 403/451，一次封禁就把整条流锁死到下个进程。
           * 现在按「很久之后再试」处理，并留一行日志说清是哪一种。
           */
          banned = true; state = 'limited'
          bannedRetryAt = deps.now() + crossAssetPolicy.reconnect.bannedRetryMs
          deps.log?.({ level: 'warn', message: 'cross-asset: request banned', metadata: {
            marker: 'MI_CROSS_ASSET_BANNED', retryAt: new Date(bannedRetryAt).toISOString(), state } })
        } else state = 'unavailable'
        scheduleReconnect('error')
      }
    })()
    pending = operation
    pendingSinceMs = deps.now()
    void operation.finally(() => { if (pending === operation) { pending = undefined; pendingSinceMs = null } })
  }

  async function reconcile() {
    if (checking || disposed) return
    checking = true
    try {
      if (banned && bannedRetryAt !== 0 && deps.now() >= bannedRetryAt) {
        banned = false; bannedRetryAt = 0
        deps.log?.({ level: 'info', message: 'cross-asset: ban window elapsed', metadata: { marker: 'MI_CROSS_ASSET_BANNED_RETRY', state } })
      }
      const nextEnabled = await deps.readEnabled()
      if (disposed) return
      enabled = nextEnabled
      // 服务侧租约跟着**模块启用态**走：启用即持有、停用即释放。面板关掉不再等于停止采集。
      // 幂等：同一个 id 每拍 renew 一次；只有「没持有」时才 acquire，所以两次 acquire 不会变成两份轮询。
      if (supervising && enabled) {
        if (moduleLeaseId !== undefined && leases.has(moduleLeaseId)) leases.renew(moduleLeaseId)
        else {
          const lease = leases.acquire()
          if (lease.state === 'active') moduleLeaseId = lease.leaseId
          else deps.log?.({ level: 'warn', message: 'cross-asset: module lease unavailable', metadata: { state: lease.state } })
        }
      } else if (supervising && moduleLeaseId !== undefined) {
        leases.release(moduleLeaseId)
        moduleLeaseId = undefined
      }
      if (!enabled || !leases.count()) { stop(); state = enabled ? 'stale' : 'disabled'; return }
      if (!timer) timer = setInterval(() => { void reconcile() }, crossAssetPolicy.leases.profileCheckMs)
      if (storageBlocked) { state = storageBlocked; return }
      /**
       * 看门狗（2026-12-12 停摆两小时）：`launch()` 第一行是 `if (pending) return`，而 `pending`
       * 只在那一轮结算时清掉。一次「既不 resolve 也不 reject」的操作会把闸一直占着——之后每次
       * launch 都被拦掉，而且**一条日志都没有**，只有保留期还在剪旧 K 线。
       * 超过两倍请求超时仍未结算，就当卡死：中止这一轮、放开闸，下面照常重新起一轮。
       */
      /**
       * 停摆探针（Chief 2026-12-12 立、2026-12-13 改判）：**该收的 bar 没到**才留一行具名日志。
       *
       * 带 `lastBarOpen / expectedClose / lateByMs / admittedAssets / stream / pending` 与 `state`：
       * 没有它，停采只表现成「行数在减」；而按固定毫秒判又会在正常的 5 分钟节拍上每拍误报一条。
       * 同一段停摆每 5 分钟最多一行（真停摆时仍要能持续看见）。
       */
      const stall = lastPersistedBarOpenMs === null
        ? undefined
        : crossAssetStallOf({ nowMs: deps.now(), lastBarOpenMs: lastPersistedBarOpenMs, intervalMs: crossAssetPolicy.intervalMs })
      if (stall !== undefined && deps.now() - lastStallLoggedAt >= crossAssetStallProbePolicy.repeatMs) {
        lastStallLoggedAt = deps.now()
        deps.log?.({ level: 'warn', message: 'cross-asset: collection stalled', metadata: {
          marker: 'MI_CROSS_ASSET_STALLED', state, pending: pending !== undefined, stream: stream !== undefined,
          admittedAssets: admittedAssets.length,
          lastBarOpen: new Date(lastPersistedBarOpenMs!).toISOString(),
          expectedClose: new Date(stall.expectedCloseMs).toISOString(),
          lateByMs: stall.lateByMs,
          lastSuccessfulWriteAt } })
      }
      if (pending !== undefined && pendingSinceMs !== null && deps.now() - pendingSinceMs > stallWatchdogMs) {
        deps.log?.({ level: 'warn', message: 'cross-asset: inflight operation stalled',
          metadata: { marker: 'MI_CROSS_ASSET_WATCHDOG', pendingMs: deps.now() - pendingSinceMs, state, socket: stream !== undefined, admitted: admittedAssets.length, lastSuccessfulWriteAt } })
        stop()
        pending = undefined
        pendingSinceMs = null
      }
      if (stream && !pending) {
        if (!persist(stream.takeClosed(), 'ws')) return
        const now = deps.now()
        const endMs = Math.floor(now / crossAssetPolicy.intervalMs) * crossAssetPolicy.intervalMs
        if (now - endMs >= crossAssetPolicy.repair.missingGraceMs && now - lastRepairAt >= crossAssetPolicy.repair.minIntervalMs &&
          !testController && !banned && now >= limitedUntil && !reconnectTimer) {
          const missing = admittedAssets.map(asset => crossAssetPolicy.binanceAssets[asset]).some(symbol => !deps.store.queryAt({
            symbol, fromMs: endMs - crossAssetPolicy.intervalMs, toMs: endMs - crossAssetPolicy.intervalMs, asOfMs: now
          }).some(bar => bar.barEndMs === endMs))
          if (missing) { lastRepairAt = now; launch(true) }
        }
      }
      if (!stream) launch()
    } catch (error) {
      stop(); state = 'unavailable'
      deps.log?.({ level: 'warn', message: 'cross-asset: reconcile failed', metadata: { error: error instanceof Error ? error.message : String(error) } })
    } finally { checking = false }
  }

  const runtime = {
    /**
     * 监督入口：让「模块启用态」在没有面板订阅时也能被读到。
     *
     * 幂等（重复调用只有一份定时器、一份租约）；它只调同一个 `reconcile`，**不是第二条轮询路径**——
     * 采集仍然由 `enabled + 租约 + 单飞` 决定。停用后这里只读配置、不采数据（`reconcile` 会 `stop()`），
     * 所以「停用必须真的停」指的是采集停，不是把这个读配置的节拍也杀掉（杀掉就没人发现它被重新启用了）。
     */
    start() {
      if (disposed || supervisor !== undefined) return
      supervising = true
      supervisor = setInterval(() => { void reconcile() }, crossAssetPolicy.leases.profileCheckMs)
      void reconcile()
    },
    async acquire() {
      if (disposed) return { state: 'unavailable' as const }
      const lease = leases.acquire()
      if (lease.state === 'active') await reconcile()
      return lease
    },
    async renew(leaseId: string) { const result = leases.renew(leaseId); await reconcile(); return result },
    async release(leaseId: string) {
      const result = leases.release(leaseId); await reconcile(); return result
    },
    async refresh(leaseId: string) {
      if (!leases.has(leaseId) || disposed) return { state: 'expired' }
      await reconcile()
      if (!enabled) return { state: 'disabled' }
      if (pending || testController) return { state: 'busy' }
      if (deps.now() < limitedUntil) return { state: 'limited' }
      banned = false
      storageBlocked = undefined
      launch()
      return { state: 'accepted' }
    },
    async maintain(leaseId: string, asset: BinanceAsset, signal?: AbortSignal) {
      if (!leases.has(leaseId) || disposed) return { state: 'expired' as const }
      if (!Object.hasOwn(crossAssetPolicy.binanceAssets, asset)) return { state: 'invalid' as const }
      if (maintenancePending) return { state: 'busy' as const }
      maintenancePending = true
      const step = crossAssetPolicy.intervalMs
      const endMs = Math.floor(deps.now() / step) * step
      const nextBarOpenMs = maintenanceNextByAsset.get(asset) ?? Math.max(0, endMs - crossAssetPolicy.repair.trailingBars * step)
      try {
        let bars: readonly ClosedBar[]
        try {
          bars = await deps.client.fetchClosedBars({ asset, endMs, limit: crossAssetPolicy.repair.trailingBars }, { signal })
        } catch {
          if (signal?.aborted) {
            maintenanceNextByAsset.set(asset, nextBarOpenMs)
            return { state: 'cancelled' as const, nextBarOpenMs }
          }
          return { state: 'unavailable' as const, nextBarOpenMs }
        }
        const ordered = [...bars].sort((a, b) => a.barOpenMs - b.barOpenMs)
        for (const item of ordered) {
          if (item.barOpenMs < nextBarOpenMs) continue
          if (signal?.aborted) {
            maintenanceNextByAsset.set(asset, item.barOpenMs)
            return { state: 'cancelled' as const, nextBarOpenMs: item.barOpenMs }
          }
          if (!persist([item], 'rest')) return { state: 'unavailable' as const, nextBarOpenMs: item.barOpenMs }
          maintenanceNextByAsset.set(asset, item.barOpenMs + step)
        }
        maintenanceNextByAsset.delete(asset)
        return { state: 'completed' as const }
      } finally { maintenancePending = false }
    },
    async cancelInterfaceTest() { testController?.abort(); return { state: 'cancelled' as const } },
    async testInterface() {
      if (disposed) return { state: 'unavailable' }
      if (testController || pending) return { state: 'busy' }
      if (deps.now() < limitedUntil || banned) return { state: 'limited' }
      const control = new AbortController()
      testController = control
      const deadline = setTimeout(() => control.abort(), crossAssetPolicy.interfaceTest.deadlineMs)
      // The sampling socket is chosen here because it belongs to this runtime's lifecycle: the live
      // collection socket when one exists, and a temporary one this test owns and must close.
      const sampling = stream ?? (testSocket = deps.createStream(() => undefined))
      try {
        return await createCrossAssetInterfaceTest({
          now: deps.now, sampling,
          fetchClosedBars: (input, sample) => deps.client.fetchClosedBars(input, sample),
          onRateLimited: retryAfterMs => {
            limitedUntil = deps.now() + (retryAfterMs ?? crossAssetPolicy.http.retryFallbackMs)
          },
          onBanned: () => { banned = true }
        }).run(control.signal)
      } finally {
        clearTimeout(deadline)
        testSocket?.close(); testSocket = undefined
        testController = undefined
      }
    },
    snapshot() {
      const incoming = stream?.snapshot().quotes
      const rows = Object.keys(crossAssetPolicy.assets) as CrossAssetRow[]
      const quotes = Object.fromEntries(rows.map(row => {
        const asset = crossAssetPolicy.liveQuoteAssets[row] as BinanceAsset
        return [row, admittedAssets.includes(asset) && incoming ? incoming[asset] : { state: 'missing' as const }]
      })) as Record<CrossAssetRow, RowQuote>
      const decimals = Object.fromEntries(rows.flatMap(row => {
        const value = priceDecimals[crossAssetPolicy.liveQuoteAssets[row] as BinanceAsset]
        return value === undefined ? [] : [[row, value]]
      })) as Partial<Record<CrossAssetRow, number>>
      return { state, quotes, priceDecimals: decimals }
    },
    async whenIdle() { await pending },
    /** The channel state only: never a lease id or an endpoint. */
    leaseState() { return disposed ? 'unknown' as const : leases.state() },
    diagnostics() {
      const current = stream?.snapshot()
      return { activeLeases: disposed ? 0 : leases.count(), physicalSockets: Number(!!stream) + Number(!!testSocket),
        pendingRest: Number(!!pending), pendingSinceMs, admitted: admittedAssets.length, closedBacklog: current?.closedCount ?? 0,
        closedBacklogPeak: Math.max(closedBacklogPeak, current?.closedCount ?? 0), lastSuccessfulWriteAt, state }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      testController?.abort()
      stop()
      if (supervisor) clearInterval(supervisor)
      supervisor = undefined
      supervising = false
      // 服务侧租约随运行时一起放掉：不许留下一个永远跑着的轮询。
      if (moduleLeaseId !== undefined) { leases.release(moduleLeaseId); moduleLeaseId = undefined }
      await runtime.whenIdle()
    }
  }
  return runtime
}
