import type {
  FearGreedSnapshotQueryInput,
  FearGreedSnapshotResult
} from '../contracts/fearGreedQueryContracts'
import type {
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult
} from '../contracts/sentimentOptionsContracts'
import type { OptionSkewStoreRead } from '../store/optionSkewPointStore'
import type {
  DvolIndex, DvolReadResult, DvolSeriesQueryInput, DvolSeriesResult
} from '../volatility/dvolReading'
import type { FearGreedPipeline } from './fearGreedDailyPoints'
import { queryFearGreedSnapshot as queryFearGreedSnapshotWithPipeline } from './fearGreedSnapshotQuery'
import { querySentimentOptionsCard as querySentimentOptionsCardWithPipeline } from './sentimentOptionsCardQuery'

/**
 * 情绪读口（§4.1.19 ① / §4.1.20.2：从原产品公开查询面迁回能力公开入口）。
 *
 * 归本能力的数据读法只有两条查询：恐贪快照与情绪/期权合并卡。合并卡的四个读数（期权偏斜、
 * VIX、DVOL、BTC 日收盘）由本能力公开入口持有：平台装配经 `configureSentimentReadPorts`
 * 一次绑定自己的 store；源目录就绪度由装配以 `readSkewReadiness` 传入（本包不 import 产品源目录）。
 *
 * 失败语义与旧产品 `publicQueryService` 逐值一致：
 * - 快照与合并卡都同步/纯读，本读口只补上 `Promise` 外形与管线注入；
 * - 未绑定 reader 或读口未配置时回复显式 unavailable/not-connected，不当成空读数。
 */
export type SentimentReadPortInput = Readonly<{
  pipeline: FearGreedPipeline
  readSkewReadiness?: () => string | undefined
  readOptionSkew?: () => OptionSkewStoreRead
  readVixRecent?: () => readonly Readonly<{ atMs: number; value: number }>[]
  readDvol?: (index: DvolIndex) => DvolReadResult
  readDvolSeries?: (input: DvolSeriesQueryInput) => DvolSeriesResult
  readBtcDayClose?: (day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined
}>

export type SentimentReadPort = Readonly<{
  queryFearGreedSnapshot: (input: FearGreedSnapshotQueryInput) => Promise<FearGreedSnapshotResult>
  querySentimentOptionsCard: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
  setOptionSkewReader: (reader: (() => OptionSkewStoreRead) | undefined) => void
  setVixRecentReader: (reader: (() => readonly Readonly<{ atMs: number; value: number }>[]) | undefined) => void
  setDvolReader: (reader: ((index: DvolIndex) => DvolReadResult) | undefined) => void
  setDvolSeriesReader: (reader: ((input: DvolSeriesQueryInput) => DvolSeriesResult) | undefined) => void
  readDvolSeries: (input: DvolSeriesQueryInput) => Promise<DvolSeriesResult>
  setBtcDayCloseReader: (
    reader: ((day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined) | undefined
  ) => void
}>

export function createSentimentReadPort(input: SentimentReadPortInput): SentimentReadPort {
  let optionSkewReader = input.readOptionSkew
  let vixRecentReader = input.readVixRecent
  let dvolReader = input.readDvol
  let dvolSeriesReader = input.readDvolSeries
  let btcDayCloseReader = input.readBtcDayClose

  return Object.freeze({
    queryFearGreedSnapshot: async (queryInput) =>
      queryFearGreedSnapshotWithPipeline({ ...queryInput, pipeline: input.pipeline }),
    querySentimentOptionsCard: async (queryInput) => querySentimentOptionsCardWithPipeline({
      ...queryInput,
      pipeline: input.pipeline,
      ...(input.readSkewReadiness === undefined ? {} : { readSkewReadiness: input.readSkewReadiness }),
      ...(optionSkewReader === undefined ? {} : { readOptionSkew: optionSkewReader }),
      ...(vixRecentReader === undefined ? {} : { readVixRecent: vixRecentReader }),
      ...(dvolReader === undefined ? {} : { readDvol: dvolReader }),
      ...(btcDayCloseReader === undefined ? {} : { readBtcDayClose: btcDayCloseReader })
    }),
    setOptionSkewReader(reader) {
      optionSkewReader = reader
    },
    setVixRecentReader(reader) {
      vixRecentReader = reader
    },
    setDvolReader(reader) {
      dvolReader = reader
    },
    setDvolSeriesReader(reader) {
      dvolSeriesReader = reader
    },
    readDvolSeries: async (queryInput) => {
      if (dvolSeriesReader === undefined) return { state: 'not-connected' }
      try {
        return dvolSeriesReader(queryInput)
      } catch {
        return { state: 'unavailable', failureCode: 'read-failed' }
      }
    },
    setBtcDayCloseReader(reader) {
      btcDayCloseReader = reader
    }
  })
}

let configuredReadPort: SentimentReadPort | undefined

/** 平台装配/能力 configure 在启动时绑定一次；传 `undefined` 只供用例清理。 */
export function configureSentimentReadPorts(input: SentimentReadPortInput | undefined): SentimentReadPort | undefined {
  configuredReadPort = input === undefined ? undefined : createSentimentReadPort(input)
  return configuredReadPort
}

export function sentimentReadPortsConfigured(): boolean {
  return configuredReadPort !== undefined
}

/** 晚绑定读数设置口：源采集/宏观库建好后由装配调；未配置时不报错（后续快照回显 unavailable）。 */
export function setConfiguredSentimentOptionSkewReader(reader: (() => OptionSkewStoreRead) | undefined): void {
  configuredReadPort?.setOptionSkewReader(reader)
}

export function setConfiguredSentimentVixRecentReader(
  reader: (() => readonly Readonly<{ atMs: number; value: number }>[]) | undefined
): void {
  configuredReadPort?.setVixRecentReader(reader)
}

export function setConfiguredSentimentDvolReader(
  reader: ((index: DvolIndex) => DvolReadResult) | undefined
): void {
  configuredReadPort?.setDvolReader(reader)
}

export function setConfiguredSentimentDvolSeriesReader(
  reader: ((input: DvolSeriesQueryInput) => DvolSeriesResult) | undefined
): void {
  configuredReadPort?.setDvolSeriesReader(reader)
}

export function setConfiguredSentimentBtcDayCloseReader(
  reader: ((day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined) | undefined
): void {
  configuredReadPort?.setBtcDayCloseReader(reader)
}

/**
 * 公开读口方法（平台按 manifest 的 `readPorts` / `entrypoints.handler` 调用）：
 * 未配置时显式 unavailable / not-connected，绝不把一个没装配的读口答成空数据。
 */
export const queryFearGreedSnapshot = async (
  input: FearGreedSnapshotQueryInput
): Promise<FearGreedSnapshotResult> => {
  if (configuredReadPort === undefined) {
    return { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' }
  }
  return configuredReadPort.queryFearGreedSnapshot(input)
}

export const querySentimentOptionsCard = async (
  input: SentimentOptionsCardQueryInput
): Promise<SentimentOptionsCardResult> => {
  if (configuredReadPort === undefined) {
    return {
      asOf: input.asOf,
      windowDays: input.windowDays,
      timeZone: input.timeZone,
      fearGreed: { state: 'unavailable', failureCode: 'fear-greed-query-unavailable' },
      optionSkew: { state: 'unavailable', failureCode: 'option-skew-query-unavailable' },
      vix: { state: 'unavailable', failureCode: 'vix-query-unavailable' },
      dvol: { state: 'not-connected' },
      price: { state: 'unavailable', failureCode: 'btc-price-query-unavailable' }
    }
  }
  return configuredReadPort.querySentimentOptionsCard(input)
}

export const readDvolSeries = async (
  input: DvolSeriesQueryInput
): Promise<DvolSeriesResult> => {
  if (configuredReadPort === undefined) return { state: 'not-connected' }
  return configuredReadPort.readDvolSeries(input)
}

export const sentimentReadPorts = Object.freeze({
  queryFearGreedSnapshot,
  querySentimentOptionsCard,
  readDvolSeries
})
