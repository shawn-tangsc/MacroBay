import { macroMarketSnapshotPublicPolicy } from '../../../contracts/macro/macroMarketSnapshotContracts'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'
import { crossAssetPolicy } from '../cross-asset/crossAssetPolicy'
import { crossAssetIndexSymbol } from '../cross-asset/crossAssetIndexSource'
import { sharpMoveTickBucketStart, type SharpMoveIndexSource, type SharpMoveLeg } from './marketStateSharpMove'
import type { MarketStateLegRead } from './marketStateLegRecovery'
import type { MarketStateTickReading } from './marketStateSignals'

/**
 * 急动规则的读取口：这一拍与上一拍，五条腿各自的收盘是多少。
 *
 * 它只回答一个问题——**那一刻的价格是多少**。三个状态必须分清，一个都不许合并：
 *
 * - `read`：那一刻有这根 K（或这条宏观读数），拿到收盘。
 * - `gap`：那一刻**没有**这根 K。缺口就是缺口：不填 0，也不拿前一根借位。借一根来会把「十分钟
 *   动了」算成一个从来没发生过的十五分钟收益，而读者看到的会是一个正常数字。
 * - `failed`：这次读取本身失败（库打不开、序列读不出来）。与 `gap` 是两件事：一个该查数据，
 *   一个只是那一刻没有交易。
 *
 * 纳指的来源（`real` / `proxy` / `unavailable`）随读数一起交出去，**不在下游猜**：真实纳指是
 * 十五分钟才取一次，这一刻没有那根 K 是正常的，规则要说的是「这条腿不判」而不是「读不到」。
 *
 * 本文件不接挂载、不建码、不写账本；`store` 与宏观序列由接线段以这两个读取函数注入。
 */

/** 相邻两拍之间隔几个 tick（一拍正好三个 5 分钟桶）。这里不另写数字，用扫描自己的 tick。 */
const tickIntervalMs = analysisSchedulePolicy.tickIntervalMs

export type MarketStateLegClose =
  | Readonly<{ state: 'read'; close: number }>
  | Readonly<{ state: 'gap' }>
  | Readonly<{ state: 'failed' }>

export type MarketStateTickCloses = Readonly<{
  tickBucketStart: string
  previousTickBucketStart: string | null
  indexSource: SharpMoveIndexSource
  legs: Readonly<Partial<Record<SharpMoveLeg, Readonly<{
    current: MarketStateLegClose
    previous: MarketStateLegClose
  }>>>>
}>

export type MarketStateTickReadDeps = Readonly<{
  /**
   * 收盘在 `atMs` 那一刻的那根 5 分钟 K；那一刻没有就是 `undefined`。
   *
   * 读数不得借用相邻那根：`atMs` 是拍的时刻，库里 K 按 bar 结束时刻对齐，二者同一个网格。
   */
  readClosedBar: (input: Readonly<{ symbol: string; atMs: number }>) => ClosedBar | undefined
  /** 宏观序列在 `atMs` 那一刻的读数；那一刻没有读数就是 `undefined`（同样不许沿用上一个读数）。 */
  readMacroValue: (input: Readonly<{ seriesId: string; atMs: number }>) => number | undefined
}>

/** 宏观两条腿：能答这一列的序列，按契约里的偏好顺序——与行情表那几行取源同一个顺序。 */
const macroCandidates = Object.freeze({
  dxy: macroMarketSnapshotPublicPolicy.dollarIndexPreference,
  gold: Object.freeze([macroMarketSnapshotPublicPolicy.series.gold] as const)
} as const)

function closeOf(read: () => ClosedBar | undefined): MarketStateLegClose {
  let bar: ClosedBar | undefined
  try {
    bar = read()
  } catch {
    return Object.freeze({ state: 'failed' as const })
  }
  if (bar === undefined) return Object.freeze({ state: 'gap' as const })
  const close = Number(bar.close)
  // 档里给的收盘是字符串：解析不出来就是这一格坏了，不是缺口。
  if (!Number.isFinite(close)) return Object.freeze({ state: 'failed' as const })
  return Object.freeze({ state: 'read' as const, close })
}

function macroCloseOf(deps: MarketStateTickReadDeps, atMs: number, candidates: readonly string[]): MarketStateLegClose {
  let failed = false
  for (const seriesId of candidates) {
    try {
      const value = deps.readMacroValue({ seriesId, atMs })
      // 偏好顺序里第一个「此刻有读数」的序列胜出；没有就继续往下找，不把两个序列的读数拼成一条。
      if (value !== undefined && Number.isFinite(value)) return Object.freeze({ state: 'read' as const, close: value })
    } catch {
      failed = true
    }
  }
  return failed ? Object.freeze({ state: 'failed' as const }) : Object.freeze({ state: 'gap' as const })
}

function cryptoLegSymbol(leg: 'index' | 'btc' | 'eth', indexSource: SharpMoveIndexSource): string | undefined {
  if (leg === 'index') return crossAssetIndexSymbol(indexSource)
  return crossAssetPolicy.assets[leg]
}

function legCloses(
  leg: SharpMoveLeg,
  currentAtMs: number,
  previousAtMs: number | undefined,
  indexSource: SharpMoveIndexSource,
  deps: MarketStateTickReadDeps
): Readonly<{ current: MarketStateLegClose; previous: MarketStateLegClose }> {
  if (leg === 'dxy' || leg === 'gold') {
    return Object.freeze({
      current: macroCloseOf(deps, currentAtMs, macroCandidates[leg]),
      previous: previousAtMs === undefined
        ? Object.freeze({ state: 'gap' as const })
        : macroCloseOf(deps, previousAtMs, macroCandidates[leg])
    })
  }
  const symbol = cryptoLegSymbol(leg, indexSource)
  // 来源本身给不出这一行（纳指的源不可用）就是读失败，不是「这一刻没有交易」。
  if (symbol === undefined) {
    return Object.freeze({
      current: Object.freeze({ state: 'failed' as const }),
      previous: Object.freeze({ state: 'failed' as const })
    })
  }
  return Object.freeze({
    current: closeOf(() => deps.readClosedBar({ symbol, atMs: currentAtMs })),
    previous: previousAtMs === undefined
      ? Object.freeze({ state: 'gap' as const })
      : closeOf(() => deps.readClosedBar({ symbol, atMs: previousAtMs }))
  })
}

/**
 * 读这一拍。
 *
 * 「本拍那根」= **在拍的时刻收盘的那根 5 分钟 K**（K 按结束时刻对齐，与拍同一个网格）；
 * 「上一拍那根」= 早一个 tick 收盘的那根。两者之间正好十五分钟，这就是这条规则要的那个收益。
 */
export function readMarketStateTick(
  input: Readonly<{
    asOf: string
    tickBucketStart: string
    previousTickBucketStart: string | null
    indexSource: SharpMoveIndexSource
  }>,
  deps: MarketStateTickReadDeps
): MarketStateTickCloses {
  const tickAt = sharpMoveTickBucketStart(input.tickBucketStart)
  const currentAtMs = tickAt === undefined ? Number.NaN : Date.parse(tickAt)
  const previousAtMs = input.previousTickBucketStart === null || !Number.isFinite(currentAtMs)
    ? undefined
    : currentAtMs - tickIntervalMs
  const legs: Partial<Record<SharpMoveLeg, Readonly<{ current: MarketStateLegClose; previous: MarketStateLegClose }>>> = {}
  for (const leg of ['index', 'btc', 'eth', 'dxy', 'gold'] as const) {
    legs[leg] = legCloses(leg, currentAtMs, previousAtMs, input.indexSource, deps)
  }
  return Object.freeze({
    tickBucketStart: input.tickBucketStart,
    previousTickBucketStart: input.previousTickBucketStart,
    indexSource: input.indexSource,
    legs: Object.freeze(legs)
  })
}

/**
 * 把两个读取函数接到真库与宏观序列上，得到一个**可以直接被挂载的**读一拍函数。
 *
 * 三个依赖都是外面已有的东西，这里不新建数据源：
 *
 * - `readStore`：跨资产存量（`crossAssetStore.queryAt`），窗口用 `asOfMs` 做知识时刻，所以
 *   历史回看不会读到当时的未来。
 * - `readMacroSeries`：宏观序列（`macroMarket.store.series`），美元与黄金两条腿的唯一来源。
 * - `readIndexSource`：这一拍纳指走哪条腿，从面板快照里读出来（`indexSource`），不在这里重算。
 *
 * 两个读取函数都只认**正好落在那一刻**的读数：窗口读回来之后按时刻对齐，对不上就是缺口。
 * 借用相邻那根会把「二十分钟动了」说成「十五分钟动了」，而读者看到的会是一个正常数字。
 */
export type MarketStateTickReaderDeps = Readonly<{
  /**
   * 上一拍每条腿**是否已经超阈**（2026-12-10 状态机，与区间突破同一套语义）。
   * 必须持久（wiring 落在 `cross_asset_meta`）：只放内存，重启后第一拍会把「一直在超阈」误判成新命中。
   */
  readPreviousExceeded?: (input: Readonly<{
    tickBucketStart: string
    previousTickBucketStart: string
  }>) => Readonly<Partial<Record<SharpMoveLeg, boolean>>> | Promise<Readonly<Partial<Record<SharpMoveLeg, boolean>>>>
  readStore: (input: Readonly<{ symbol: string; fromMs: number; toMs: number; asOfMs: number }>) => readonly ClosedBar[]
  readMacroSeries: (seriesId: string, fromMs: number, toMs: number) => readonly Readonly<{ atMs: number; value: number }>[]
  readIndexSource: (input: Readonly<{ asOf: string }>) => Promise<SharpMoveIndexSource> | SharpMoveIndexSource
}>

export function createMarketStateTickReader(
  deps: MarketStateTickReaderDeps
): (input: Readonly<{ asOf: string }>) => Promise<MarketStateTickReading> {
  /**
   * 状态机（2026-12-10）：填「上一拍每条腿是否已超阈」。放在 async 这一层而不是下面那个纯组装函数里——
   * 那里是同步的（多处调用），读持久状态是异步的。缺省不装就原样返回（老装配、回放不变）。
   */
  const withPreviousExceeded = async (reading: MarketStateTickReading): Promise<MarketStateTickReading> => {
    if (deps.readPreviousExceeded === undefined) return reading
    const previousExceeded = await deps.readPreviousExceeded({
      tickBucketStart: reading.tickBucketStart,
      previousTickBucketStart: reading.previousTickBucketStart ?? reading.tickBucketStart
    })
    return { ...reading, previousExceeded }
  }
  return async ({ asOf }) => {
    const indexSource = await deps.readIndexSource({ asOf })
    const asOfMs = Date.parse(asOf)
    if (!Number.isFinite(asOfMs)) {
      // 时刻读不出来就没有一个能去重、能放置的拍：交给规则按「窗口不连续」处置，不在这里猜。
      const unplaceable = readMarketStateTick(
        { asOf, tickBucketStart: asOf, previousTickBucketStart: null, indexSource },
        { readClosedBar: () => undefined, readMacroValue: () => undefined }
      )
      return withPreviousExceeded(toMarketStateTickReading(unplaceable))
    }
    // 拍桶：扫描的 tick 起点。抖动不进键、也不进比较。
    const tickBucketMs = Math.floor(asOfMs / analysisSchedulePolicy.tickIntervalMs) * analysisSchedulePolicy.tickIntervalMs
    const closes = readMarketStateTick({
      asOf,
      tickBucketStart: new Date(tickBucketMs).toISOString(),
      previousTickBucketStart: new Date(tickBucketMs - analysisSchedulePolicy.tickIntervalMs).toISOString(),
      indexSource
    }, {
      // 窗口正好落在「收盘于 atMs 的那根 K」自己的 open..end 上；取回来再按结束时刻对齐。
      readClosedBar: ({ symbol, atMs }) => deps.readStore({
        symbol, fromMs: atMs - crossAssetPolicy.intervalMs, toMs: atMs, asOfMs
      }).find(bar => bar.barEndMs === atMs),
      // 宏观读数同理：只认正好在那一刻的那个点，不沿用上一个。
      readMacroValue: ({ seriesId, atMs }) => deps.readMacroSeries(
        seriesId, atMs - crossAssetPolicy.intervalMs, atMs
      ).find(point => point.atMs === atMs)?.value
    })
    return withPreviousExceeded(toMarketStateTickReading(closes))
  }
}

/**
 * 读取口的结果 → 规则层的输入。
 *
 * 本拍读到了、上一拍没读到：交给规则当 `previousClose: null`（它会说「上一拍这根缺」）；
 * 本拍就没读到：整条腿不出现（它会说「读不到」）。两处都不在这里编一个数。
 */
export function toMarketStateTickReading(closes: MarketStateTickCloses): MarketStateTickReading {
  const legs: Record<string, { close: number; previousClose: number | null }> = {}
  const legStates: Record<string, MarketStateLegRead> = {}
  for (const leg of ['index', 'btc', 'eth', 'dxy', 'gold'] as const) {
    const read = closes.legs[leg]
    // 可读性照实翻译：没读到就把「为什么」带出去，缺的那两种原因不许合并成一个「没有」。
    if (read === undefined || read.current.state !== 'read') {
      const current = read?.current
      legStates[leg] = current?.state === 'failed'
        ? Object.freeze({ state: 'missing' as const, reason: 'failed' as const })
        : Object.freeze({ state: 'missing' as const, reason: 'gap' as const })
      continue
    }
    legStates[leg] = Object.freeze({ state: 'read' as const })
    legs[leg] = {
      close: read.current.close,
      previousClose: read.previous.state === 'read' ? read.previous.close : null
    }
  }
  return {
    tickBucketStart: closes.tickBucketStart,
    previousTickBucketStart: closes.previousTickBucketStart,
    indexSource: closes.indexSource,
    legs,
    legStates: Object.freeze(legStates) as MarketStateTickReading['legStates']
  }
}
