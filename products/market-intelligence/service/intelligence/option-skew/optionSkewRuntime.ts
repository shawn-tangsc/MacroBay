import type { JobRuntime } from '@platform/jobs'

import { computeOptionSkew } from './optionSkewCalculator'
import type { DeribitChainSnapshot, DeribitOptionsClient } from './deribitOptionsClient'
import type { OptionSkewPointStore } from './optionSkewPointStore'
import { optionSkewPolicy, utcDayOf, type OptionSkewPoint, type OptionSkewStoreState } from './optionSkewPolicy'
import { aggregateOptionsExpiries, type OptionsExpirySnapshot } from '../macro-calendar/options-expiry/optionsExpiryAggregator'

export type OptionSkewRunResult =
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'recorded'; day: string; riskReversal: number }>
  | Readonly<{ state: 'skipped'; failureCode: string }>

/**
 * Startup catch-up: the reader switched the source on, restarted the app, and the hourly job has
 * not fired yet — the card would sit empty for up to an hour. If today has no point yet, one round
 * runs at startup. Same-day reads already replace each other, so this cannot double-write a day.
 */
export function needsStartupCatchUp(input: { state: OptionSkewStoreState; nowMs: number }): boolean {
  const today = utcDayOf(new Date(input.nowMs).toISOString())
  const newestDay = input.state.points[input.state.points.length - 1]?.day
  return newestDay === undefined || newestDay < today
}

export type OptionSkewRuntime = Readonly<{
  run: (nowMs?: number) => Promise<OptionSkewRunResult>
  probe: () => Promise<Readonly<{ state: 'available' } | { state: 'unavailable'; failureCode: string }>>
  /** Arm or drop the schedule to match the switch; the handler itself re-checks as well. */
  sync: () => Promise<void>
  start: () => void
}>

/**
 * The one writer of the option-skew point store.
 *
 * Collection is product-owned (design §2.3), not the generic metric adapter: one round is two
 * requests, and only the computed 30-day point is stored — never the chain itself. A failed round
 * records its health and leaves the stored days alone, so "could not fetch" never turns into a
 * carried-forward value.
 */
export function createOptionSkewRuntime(deps: {
  jobRuntime: Pick<JobRuntime, 'registerHandler' | 'setSchedule' | 'removeSchedule'>
  store: OptionSkewPointStore
  client: DeribitOptionsClient
  isEnabled: () => Promise<boolean>
  now?: () => string
  log?: (entry: Readonly<{ level: 'info' | 'warn'; message: string }>) => void
  /**
   * 到期规模快照的写入口（R46 §5）：**同一轮采集顺手算**，不额外拉链、不加作业。
   * 不注入就不写——偏斜卡不依赖它，测试与只读装配可以只要偏斜。
   */
  expirySnapshots?: Readonly<{
    write: (snapshots: readonly OptionsExpirySnapshot[]) => number
    purge: (today: string) => number
  }>
}): OptionSkewRuntime {
  const now = deps.now ?? (() => new Date().toISOString())
  const log = deps.log ?? (() => undefined)

  async function enabled(): Promise<boolean> {
    try {
      return await deps.isEnabled()
    } catch {
      return false
    }
  }

  async function run(nowMs?: number): Promise<OptionSkewRunResult> {
    if (!(await enabled())) return { state: 'disabled' }
    const at = nowMs === undefined ? now() : new Date(nowMs).toISOString()
    const snapshot = await deps.client.fetchChain(Date.parse(at))
    if (snapshot.state === 'unavailable') {
      // 抓失败：偏斜与到期规模两边都算「这一轮没采到」。
      await deps.store.recordFetchFailure({ at, failureCode: snapshot.failureCode })
      log({ level: 'warn', message: `Option skew fetch failed: ${snapshot.failureCode}.` })
      return { state: 'skipped', failureCode: snapshot.failureCode }
    }
    /**
     * 链抓到了：**先清掉上一轮的抓取失败**（架构师 2026-11-25）。
     *
     * 到期规模在这一轮里已经要被写进表了；后面 `computeOptionSkew` 算不算得出 25Δ 括号，
     * 是偏斜卡的事。不清这一步，上一轮断网留下的失败码会让今天有数的到期显示成「暂时读不到」。
     */
    await deps.store.clearFetchFailure({ at })

    // 到期规模：链已经在这一轮里了，按 `settlement_period='month'` 聚合并写快照表。
    // 失败只记一条日志——它不该让偏斜那一轮变成失败（两张卡共用一次采集，一张腿断不该连累另一张）。
    recordExpiries(snapshot)

    const computed = computeOptionSkew({
      instruments: snapshot.instruments,
      quotes: snapshot.quotes,
      nowMs: Date.parse(at)
    })
    if (computed.state === 'failed') {
      // A day with no usable bracket is not written: interpolating between far expiries or across a
      // missing wing would invent a number the venue never quoted.
      await deps.store.recordFailure({ at, failureCode: computed.failureCode })
      log({ level: 'warn', message: `Option skew not computed: ${computed.failureCode}.` })
      return { state: 'skipped', failureCode: computed.failureCode }
    }

    const point: OptionSkewPoint = {
      day: utcDayOf(snapshot.observedAt),
      observedAt: snapshot.observedAt,
      ...computed.legs,
      tenorDays: 30
    }
    await deps.store.recordPoint(point)
    return { state: 'recorded', day: point.day, riskReversal: point.riskReversal }
  }

  function recordExpiries(snapshot: Extract<DeribitChainSnapshot, { state: 'available' }>): void {
    const sink = deps.expirySnapshots
    if (sink === undefined) return
    try {
      const chains = snapshot.chains.map((chain) => ({
        currency: chain.currency,
        observedAt: snapshot.observedAt,
        contracts: chain.instruments.map((instrument) => ({
          instrumentName: instrument.instrumentName,
          expiryMs: instrument.expiryMs,
          // 缺面值/缺档位**不当 1、不当 month**：交给聚合器数成丢弃，静默补默认值就是编数据。
          contractSize: instrument.contractSize ?? 0,
          settlementPeriod: instrument.settlementPeriod ?? '',
          optionType: instrument.optionType
        })),
        quotes: chain.quotes.map((quote) => ({
          instrumentName: quote.instrumentName,
          openInterest: quote.openInterest,
          ...(quote.underlyingPrice === undefined ? {} : { underlyingPrice: quote.underlyingPrice })
        }))
      }))
      const aggregation = aggregateOptionsExpiries(chains)
      const written = sink.write(aggregation.snapshots)
      sink.purge(utcDayOf(snapshot.observedAt))
      const dropped = aggregation.dropped
      const droppedTotal = dropped.notMonthly + dropped.outsideExpiryWindow + dropped.noContractSize
        + dropped.noQuote + dropped.noUnderlyingPrice + dropped.unreadableExpiry
      if (droppedTotal > 0) {
        log({ level: 'warn', message: `Options expiry rows dropped: ${JSON.stringify(dropped)}.` })
      }
      if (written > 0) log({ level: 'info', message: `Options expiry snapshots written: ${written}.` })
    } catch {
      log({ level: 'warn', message: 'Options expiry snapshot write failed.' })
    }
  }

  async function sync(): Promise<void> {
    if (!(await enabled())) {
      deps.jobRuntime.removeSchedule?.(optionSkewPolicy.jobId)
      return
    }
    deps.jobRuntime.setSchedule({
      id: optionSkewPolicy.jobId,
      owner: 'product',
      productId: optionSkewPolicy.productId,
      handlerId: optionSkewPolicy.jobId,
      title: 'Collect the BTC option skew',
      audience: 'user',
      trigger: { kind: 'interval', intervalMs: optionSkewPolicy.intervalMs, anchor: 'lastComplete' },
      payload: {}
    } as never)
  }

  return Object.freeze({
    run,
    async probe() {
      return deps.client.probe()
    },
    sync,
    start() {
      deps.jobRuntime.registerHandler(optionSkewPolicy.jobId, async (_payload, context) => {
        const result = await run()
        await context.log({
          level: result.state === 'recorded' ? 'info' : 'warn',
          message: result.state === 'recorded'
            ? `Option skew recorded for ${result.day}: ${result.riskReversal}.`
            : `Option skew round ended ${result.state}${'failureCode' in result ? ` (${result.failureCode})` : ''}.`
        })
        await context.result?.({
          counts: result.state === 'recorded'
            ? { total: 1, succeeded: 1, failed: 0, skipped: 0 }
            : result.state === 'disabled'
              ? { total: 1, succeeded: 0, failed: 0, skipped: 1 }
              : { total: 1, succeeded: 0, failed: 1, skipped: 0 }
        })
      })
      void sync()
    }
  })
}