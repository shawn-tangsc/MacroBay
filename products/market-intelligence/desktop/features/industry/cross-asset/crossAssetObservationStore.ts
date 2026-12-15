import { withQueryDeadline } from '../../../shared/ipc/queryDeadline'
import type { createCrossAssetObservationClient } from '../../../shared/ipc/crossAssetObservationClient'
import type { CrossAssetRange, CrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'

/**
 * 跨资产快照的**唯一一条读**，按客户端实例共享。
 *
 * 为什么要有这个文件（2026-12-14）：看板上两个消费者——子鼠卡那张面板、驾驶舱的现价——都通过
 * `useCrossAssetObservation` 读同一份 24h 快照，而它们拿的是**同一个客户端实例**。以前每个 hook
 * 实例各跑一套 1 秒轮询，于是同一份读数被 acquire 两次、每秒 query 两次；切回看板时两套一起恢复。
 * 现在「客户端 → 一条读」由这里持有，hook 只订阅；最后一个订阅者卸载时释放租约、清掉所有定时器。
 *
 * 共享的边界只到同一个客户端对象为止：不同实例（用例注入的假客户端、示例模式的反向通道）各有各的读，
 * 互不影响。这也是用例隔离能成立的原因——假客户端卸载后条目即被删除。
 */

export const crossAssetViewPolicy = Object.freeze({
  queryMs: 1000,
  renewMs: 10_000,
  /**
   * Before the first successful read, a failed lease or query is "not ready yet", not "the read
   * failed": the runtime warms up for a moment on first open. Retry on this ladder (≈31s in total)
   * and only then show the error state — a terminal state is required, otherwise a broken runtime
   * would spin forever instead of saying so.
   */
  firstReadBackoffMs: Object.freeze([1000, 2000, 4000, 8000, 16000] as const)
})

export type CrossAssetObservationClient = ReturnType<typeof createCrossAssetObservationClient>

export type CrossAssetObservationView = Readonly<{
  range: CrossAssetRange
  setRange: (range: CrossAssetRange) => void
  snapshot?: CrossAssetSnapshot
  /**
   * 最近一次成功读数，**不管窗口**：读者把面板切到 1H 时 `snapshot` 会先空一拍（那份 24H 不适用），
   * 但驾驶舱现价要的是报价本身，不是曲线窗口——它读这一个，不许跟着变空。
   */
  latest?: CrossAssetSnapshot
  state: 'loading' | 'ready' | 'error'
  /** The rows on screen are from an earlier successful read; the newest attempt failed. */
  stale: boolean
  /** Why it is unavailable: an unreadable contract needs a restart, a failed query needs a retry. */
  failure?: 'query' | 'contract'
  refreshing: boolean
  refresh: () => Promise<void>
}>

/** `enabled: false` 那一路（客户端还没放行、或这一路要看的格都关了）：一次请求都不发。 */
export const emptyCrossAssetObservationView: CrossAssetObservationView = Object.freeze({
  range: '24h' as CrossAssetRange,
  setRange: () => undefined,
  snapshot: undefined,
  latest: undefined,
  state: 'loading' as const,
  stale: false,
  failure: undefined,
  refreshing: false,
  refresh: async () => undefined
})

export type CrossAssetObservationHandle = Readonly<{
  /** 当前读数（同一个对象在两次变化之间保持不变，供 `useSyncExternalStore` 比较）。 */
  view: () => CrossAssetObservationView
  subscribe: (listener: () => void) => () => void
  /**
   * 这一个消费者现在要不要读（`false` = 页签被切走、或这一路要看的格都关了）。
   *
   * 与 `dispose` 分开的原因：读者把页签切走不是卸载——**暂停不清 state**，切回来时屏幕上是
   * 上一次的读数，不是又转一次圈。所有消费者都不想要时停表并交回租约；第一个想要的回来时
   * 立刻补一次（不是等下一个 1 秒）。
   */
  setWanted: (wanted: boolean) => void
  /** 这一个订阅者走了：最后一个走时释放租约、清定时器。 */
  dispose: () => void
}>

const entries = new WeakMap<CrossAssetObservationClient, Entry>()

/** 同一个客户端只建一条读；引用计数归零时删除条目（用例隔离靠它）。 */
export function retainCrossAssetObservation(client: CrossAssetObservationClient): CrossAssetObservationHandle {
  let entry = entries.get(client)
  if (entry === undefined) {
    entry = createEntry(client)
    entries.set(client, entry)
  }
  entry.refs += 1
  const shared = entry
  /** 这个句柄当前的意愿，避免同一状态重复加减计数。 */
  let wanted = false
  return {
    view: () => shared.view,
    subscribe: (listener) => {
      shared.listeners.add(listener)
      return () => { shared.listeners.delete(listener) }
    },
    setWanted: (next) => {
      if (next === wanted) return
      wanted = next
      shared.setWanted(next)
    },
    dispose: () => {
      if (wanted) { wanted = false; shared.setWanted(false) }
      shared.refs -= 1
      if (shared.refs > 0) return
      shared.dispose()
      entries.delete(client)
    }
  }
}

type Entry = {
  refs: number
  view: CrossAssetObservationView
  listeners: Set<() => void>
  setWanted: (wanted: boolean) => void
  dispose: () => void
}

function createEntry(client: CrossAssetObservationClient): Entry {
  const listeners = new Set<() => void>()
  let view: CrossAssetObservationView = emptyCrossAssetObservationView
  let range: CrossAssetRange = '24h'
  /** The same value, readable synchronously from the timeout callbacks. */
  let snapshot: CrossAssetSnapshot | undefined
  let state: 'loading' | 'ready' | 'error' = 'loading'
  let stale = false
  let failure: 'query' | 'contract' | undefined
  let refreshing = false

  let active = false
  /** 有几个消费者现在想要读（页签活动 + 这一路没被关掉）。0 = 停表。 */
  let wanted = 0
  let disposed = false
  let generation = 0
  let failures = 0
  let queryBusy = false
  let leaseId: string | undefined
  let queryTimer: ReturnType<typeof setTimeout> | undefined
  let renewTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  const publish = (): void => {
    view = Object.freeze({
      range,
      setRange,
      // 换了窗口就先不展示旧窗口那份：它不是读者现在要看的东西。
      snapshot: snapshot?.range === range ? snapshot : undefined,
      latest: snapshot,
      state,
      stale,
      failure,
      refreshing,
      refresh
    })
    for (const listener of [...listeners]) listener()
  }

  const current = (epoch: number): boolean => active && !disposed && epoch === generation

  /**
   * A failed attempt. With rows on screen nothing is blanked: they stay and are marked stale.
   * Before the first success the panel keeps saying loading until the ladder is exhausted, and
   * only then turns to the error state.
   */
  const failed = (cause: 'query' | 'contract' = 'query'): void => {
    failures += 1
    const terminal = cause === 'contract' || failures > crossAssetViewPolicy.firstReadBackoffMs.length
    const previous = snapshot
    if (previous) {
      // With rows on screen a failure only marks them; it never blanks them into an error screen.
      snapshot = previous.mode !== 'current' ? previous : {
        ...previous, sourceState: 'unavailable', forming: { index: null, btc: null, eth: null },
        quotes: previous.quotes && Object.fromEntries(Object.entries(previous.quotes).map(([asset, quote]) =>
          [asset, quote.state === 'missing' ? quote : { ...quote, state: 'stale' }])) as CrossAssetSnapshot['quotes']
      }
      stale = true
      state = 'ready'
      publish()
      return
    }
    if (terminal) { failure = cause; state = 'error'; publish() }
  }

  const releaseLease = (id: string): void => { void client.release(id).catch(() => undefined) }

  const stop = (): void => {
    active = false
    generation++
    clearTimeout(queryTimer)
    clearTimeout(renewTimer)
    clearTimeout(retryTimer)
    queryTimer = undefined; renewTimer = undefined; retryTimer = undefined
    const id = leaseId
    leaseId = undefined
    if (id) releaseLease(id)
  }

  /**
   * The lease was lost or the runtime was not ready yet. That is not a failed read: keep the
   * panel in loading (or keep the rows it has) and come back after a backoff step.
   */
  const retry = (): void => {
    stop()
    failures += 1
    // The ladder is finite on purpose: "not ready yet" may be retried, but it must end in a
    // state the reader can act on (`error` + 再试一次) instead of a spinner that never stops.
    if (failures > crossAssetViewPolicy.firstReadBackoffMs.length) {
      if (snapshot) { stale = true; state = 'ready' } else { failure = 'query'; state = 'error' }
      publish()
      return
    }
    if (state !== 'ready') state = 'loading'
    publish()
    const delay = crossAssetViewPolicy.firstReadBackoffMs[failures - 1]!
    retryTimer = setTimeout(() => { if (!disposed) void start() }, delay)
  }

  const poll = async (epoch: number): Promise<void> => {
    if (!current(epoch)) return
    if (!queryBusy) {
      queryBusy = true
      const requestedRange = range
      try {
        const result = await withQueryDeadline(client.query({ range: requestedRange }))
        if (current(epoch) && requestedRange === range) {
          if ('schemaVersion' in result) {
            failures = 0
            snapshot = result
            state = 'ready'; failure = undefined; stale = false
            publish()
          } else failed(result.cause ?? 'query')
        }
      } catch { if (current(epoch)) failed() }
      finally { queryBusy = false }
    }
    if (current(epoch)) queryTimer = setTimeout(() => { void poll(epoch) }, crossAssetViewPolicy.queryMs)
  }

  const renew = async (epoch: number): Promise<void> => {
    if (!current(epoch) || !leaseId) return
    try {
      const result = await client.renew(leaseId)
      if (current(epoch) && result.state !== 'active') { retry(); return }
    } catch { if (current(epoch)) retry(); return }
    if (current(epoch)) renewTimer = setTimeout(() => { void renew(epoch) }, crossAssetViewPolicy.renewMs)
  }

  const start = async (): Promise<void> => {
    if (active || disposed || document.hidden) return
    active = true
    const epoch = ++generation
    void poll(epoch)
    try {
      const lease = await client.acquire()
      if (lease.state !== 'active') { if (current(epoch)) retry(); return }
      if (!current(epoch)) { releaseLease(lease.leaseId); return }
      leaseId = lease.leaseId
      renewTimer = setTimeout(() => { void renew(epoch) }, crossAssetViewPolicy.renewMs)
    } catch { if (current(epoch)) retry() }
  }

  // 窗口回到前台：只有还有消费者想要读时才补（页签被切走的那一页不许跟着窗口一起醒）。
  const visibility = (): void => { if (document.hidden) stop(); else if (wanted > 0) void start() }

  const setRange = (next: CrossAssetRange): void => {
    if (next === range) return
    range = next
    publish()
  }

  const refresh = async (): Promise<void> => {
    const id = leaseId
    if (!id || refreshing) return
    refreshing = true
    publish()
    try {
      await client.refresh(id)
    } catch {
      // A refresh that failed keeps the rows it already had and marks them as the previous read;
      // only a panel with nothing on screen falls to the error state.
      if (!disposed) { stale = true; if (state !== 'ready') state = 'error' }
    } finally { if (!disposed) { refreshing = false; publish() } }
  }

  publish()
  document.addEventListener('visibilitychange', visibility)
  return {
    refs: 0,
    get view() { return view },
    listeners,
    setWanted: (next) => {
      wanted += next ? 1 : -1
      if (wanted < 0) wanted = 0
      if (wanted > 0) { if (!active && !disposed) void start() }
      else stop()
    },
    dispose: () => {
      disposed = true
      stop()
      document.removeEventListener('visibilitychange', visibility)
      listeners.clear()
    }
  }
}
