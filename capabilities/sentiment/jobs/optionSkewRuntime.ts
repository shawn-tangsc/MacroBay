import type { JobRuntime } from '@platform/jobs'

import { computeOptionSkew } from '../option-skew/optionSkewCalculator'
import type { DeribitChainSnapshot, DeribitOptionsClient } from '../option-skew/deribitOptionsClient'
import type { DeribitDvolClient } from '../option-skew/deribitDvolClient'
import type { DvolPointStore } from '../store/deribitDvolStore'
import type { OptionSkewPointStore } from '../store/optionSkewPointStore'
import {
  OPTIONS_EXPIRY_DATABASE_UNAVAILABLE,
  optionSkewPolicy,
  utcDayOf,
  type OptionSkewPoint,
  type OptionSkewStoreState
} from '../option-skew/optionSkewPolicy'
import { optionSkewRunReport } from './optionSkewJobOutcome'
import { aggregateOptionsExpiries, aggregateOptionsExpiryDays, readOptionsExpirySourceMonths, type OptionsExpiryPeriodRow, type OptionsExpiryRoundSummary, type OptionsExpirySnapshot, type OptionsExpirySourceMonth } from '@capabilities/event-watch/browser'
import { optionsExpiryScheduleDifferenceLine, optionsExpiryScheduleDifferences } from '@capabilities/event-watch/browser'

export type OptionSkewRunResult =
  | Readonly<{ state: 'disabled' }>
  | Readonly<{
    state: 'recorded'
    day: string
    riskReversal: number
    /** 到期规模写库不可用时显式带出（偏斜本身已经记下了，不把它当成整轮成功）。 */
    expirySnapshots?: Readonly<{ state: 'unavailable'; failureCode: string }>
  }>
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
  /** 产品身份与作业 id 由装配方注入（能力包不写产品 id）。 */
  productId: string
  jobId: string
  now?: () => string
  log?: (entry: Readonly<{ level: 'info' | 'warn'; message: string }>) => void
  /**
   * DVOL（用户 2026-12-13）：与偏斜同一个 Deribit 通道、同一轮采集。任一腿读不到只记失败，
   * **不许连累偏斜那一轮**——两张卡共用一次采集，一条腿断不是整轮失败。
   */
  dvol?: Readonly<{ client: DeribitDvolClient; store: DvolPointStore }>
  /**
   * 到期规模快照的写入口（R46 §5）：**同一轮采集顺手算**，不额外拉链、不加作业。
   * 不注入就不写——偏斜卡不依赖它，测试与只读装配可以只要偏斜。
   */
  expirySnapshots?: Readonly<{
    write: (snapshots: readonly OptionsExpirySnapshot[]) => number
    /** 按档落行 + 当轮分母（R46 §2.1/§2.2，v25）：一轮一个事务，与 `write` 各写各的表。 */
    writeDays?: (rows: readonly OptionsExpiryPeriodRow[], round: OptionsExpiryRoundSummary | undefined) => number
    /** 源给的月度日程（一个月一行）。`observedAt` 是本轮读数时刻，写进来源留痕。 */
    writeMonths: (months: readonly OptionsExpirySourceMonth[], observedAt: string) => number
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
    await collectDvol(at)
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
    const expirySnapshots = recordExpiries(snapshot)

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
    return {
      state: 'recorded',
      day: point.day,
      riskReversal: point.riskReversal,
      ...(expirySnapshots === undefined ? {} : { expirySnapshots })
    }
  }

  /** DVOL 这一轮：读到了写日点，读不到只记失败；任何异常都不外抛。 */
  async function collectDvol(at: string): Promise<void> {
    const dvol = deps.dvol
    if (dvol === undefined) return
    try {
      const snapshot = await dvol.client.fetchDvol(Date.parse(at))
      if (snapshot.state === 'available') {
        await dvol.store.recordSnapshot(snapshot)
        return
      }
      await dvol.store.recordFailure({ at, failureCode: snapshot.failureCode })
      log({ level: 'warn', message: `DVOL fetch failed: ${snapshot.failureCode}.` })
    } catch {
      // 存储写失败也是「这一轮没落成」：记一条日志，别把偏斜那一轮带红。
      log({ level: 'warn', message: 'DVOL round failed to persist.' })
    }
  }

  function recordExpiries(
    snapshot: Extract<DeribitChainSnapshot, { state: 'available' }>
  ): Readonly<{ state: 'unavailable'; failureCode: string }> | undefined {
    const sink = deps.expirySnapshots
    /**
     * 装配没给库就不写——但**要说一句**。这句是「没请求」与「写了没落库」的分界：
     * 少一句，两种完全不同的毛病在日志里长得一模一样（R46 写侧 2026-11-26 的教训）。
     */
    if (sink === undefined) {
      log({ level: 'warn', message: 'Options expiry snapshots skipped: no database wired.' })
      return undefined
    }
    let stage: 'aggregate' | 'months' | 'write' | 'purge' = 'aggregate'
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
      /**
       * **源说每个月哪天几点**（用户 2026-11-26 拍）：先落这份日程，再写规模。
       * 日程与规模分开存：一个月的合约缺面值/缺摘要时，规模侧会丢，但「这个月哪天到期」照样是真的。
       */
      const months = readOptionsExpirySourceMonths(chains)
      stage = 'months'
      sink.writeMonths(months, snapshot.observedAt)
      /**
       * 源与规则对不上就记一条（只报不删）：两端值都在，是「日期挪了」还是「时刻挪了」一眼看出。
       * 判据只有 `mergeOptionsExpirySchedule` 一份，这条日志是它的输出，不是第二套比较。
       */
      const afterDay = utcDayOf(snapshot.observedAt)
      if (afterDay !== undefined) {
        for (const difference of optionsExpiryScheduleDifferences({ afterDay, source: months })) {
          log({ level: 'warn', message: JSON.stringify(optionsExpiryScheduleDifferenceLine(difference)) })
        }
      }
      const aggregation = aggregateOptionsExpiries(chains)
      stage = 'write'
      const written = sink.write(aggregation.snapshots)
      /**
       * **按档落行**（v25）：与旧表双写。顺序在 `write` 之后——新表是给人看的面板数据，
       * 旧表先留住一条能回滚的路。两步各自的失败互不牵连（见 wiring 的实现）。
       */
      const daysAggregation = aggregateOptionsExpiryDays(chains)
      const daysWritten = sink.writeDays === undefined ? 0 : sink.writeDays(daysAggregation.rows, daysAggregation.round)
      stage = 'purge'
      sink.purge(utcDayOf(snapshot.observedAt))
      /**
       * 一轮一行：链抓到几条、聚合出几行、真写进去几行、丢弃各多少——**两张表各说各的**。
       * 「拿到但算不出」与「算出来但没写」在这一行里是两个不同的数字，不再都表现为「跑完了」。
       * 按档那张表的 `dropped` 必须出现在这里（Chief 2026-11-26 第 3 条）：`unknownPeriods` /
       * `noContractSize` / `samePeriodDifferentInstant` 没有出口时，「源给什么档都照算、原值只进日志」
       * 和「每轮能看出成因」两句都是空话——分母缺数时也只剩「全都没标」这一种现象。
       */
      const shortfall = written < aggregation.snapshots.length
      const daysShortfall = daysWritten < daysAggregation.rows.length
      log({
        level: shortfall || daysShortfall ? 'warn' : 'info',
        message: `Options expiry round: chains=${snapshot.chains.map((chain) => chain.currency).join('+') || 'none'}`
          + ` aggregated=${aggregation.snapshots.length} written=${written}`
          + ` dropped=${JSON.stringify(aggregation.dropped)}`
          + `; periods=${JSON.stringify(daysAggregation.rows.reduce((counts, row) => {
            counts[row.settlementPeriod] = (counts[row.settlementPeriod] ?? 0) + 1
            return counts
          }, {} as Record<string, number>))} written=${daysWritten}`
          + ` dropped=${JSON.stringify(daysAggregation.dropped)}.`
      })
      return undefined
    } catch (error) {
      // 错误原文必须留下：只有「失败了」这一句，等于把原因又藏回去一遍。
      const reason = error instanceof Error ? error.message : String(error)
      if (reason === OPTIONS_EXPIRY_DATABASE_UNAVAILABLE) {
        // 读口缺失是「拿不到库」，不是「没采到」：显式 unavailable，不让这一轮以成功收场。
        log({ level: 'warn', message: `Options expiry snapshots unavailable: ${OPTIONS_EXPIRY_DATABASE_UNAVAILABLE}.` })
        return { state: 'unavailable', failureCode: OPTIONS_EXPIRY_DATABASE_UNAVAILABLE }
      }
      log({ level: 'warn', message: `Options expiry snapshot ${stage} failed: ${reason.slice(0, 200)}` })
      return undefined
    }
  }

  async function sync(): Promise<void> {
    if (!(await enabled())) {
      deps.jobRuntime.removeSchedule?.(deps.jobId)
      return
    }
    deps.jobRuntime.setSchedule({
      id: deps.jobId,
      owner: 'capability',
      capabilityId: 'sentiment',
      handlerId: deps.jobId,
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
      deps.jobRuntime.registerHandler(deps.jobId, async (_payload, context) => {
        const result = await run()
        const report = optionSkewRunReport(result)
        await context.log({ level: report.level, message: report.message })
        await context.result?.(report.outcome)
      })
      void sync()
    }
  })
}
