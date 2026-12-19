import type { SharpMoveIndexSource, SharpMoveLeg } from './marketStateSharpMove'
import { createMarketStateSharpMoveSignalQuery } from './marketStateSignals'
import { createMarketStateTickReader, type MarketStateTickReaderDeps } from './marketStateTickReading'
import type { ModuleSignalQuery } from './marketStateSignalContracts'
import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'

/**
 * 市场状态（急动）这条腿的挂载：三个数据入口 → 一拍读数 → 信号。
 *
 * 单独成一处是因为**这三个入口的形状就是最容易接错的地方**：存量读的是同步的 5 分钟 K（符号是
 * 准入表的闭集）、宏观序列是另一份库、纳指走哪条腿要问面板快照。包在一个函数里，装配点只剩一行，
 * 用例也能直接喂三个假入口把整条链跑通，而不必把 IPC 与保留策略一起假掉。
 *
 * 这里**不判**任何规则：拍桶、K 对齐、缺口与漏拍全在市场状态自己的读取口与判据里，一处不复制。
 */
export type MarketStateSignalMountDeps = Readonly<{
  /** 存量的闭合 5 分钟 K。符号由读取口按同一份策略给出；库自己拒收不在准入表里的符号。 */
  readClosedBars: (input: Readonly<{ symbol: string; fromMs: number; toMs: number; asOfMs: number }>) => readonly ClosedBar[]
  /** 宏观序列（美元 / 黄金两条腿的唯一来源）。 */
  readMacroSeries: (seriesId: string, fromMs: number, toMs: number) => readonly Readonly<{ atMs: number; value: number }>[]
  /** 这一刻纳指走哪条腿：照抄面板快照的结论，不在这里重算一遍选择逻辑。 */
  readIndexSource: (input: Readonly<{ asOf: string }>) => SharpMoveIndexSource
  /**
   * 状态机的持久状态：上一拍每条腿是否已超阈（读）+ 这一拍判完写回。
   * 两个都可不装（老装配、回放）：不装就没有上一拍信息，判据按「见到即新」处理。
   */
  readPreviousExceeded?: MarketStateTickReaderDeps['readPreviousExceeded']
  writeExceeded?: (input: Readonly<{
    tickBucketStart: string
    exceeded: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
  }>) => void | Promise<void>
}>

export function attachMarketStateSignals(deps: MarketStateSignalMountDeps): ModuleSignalQuery {
  return createMarketStateSharpMoveSignalQuery({
    readTick: createMarketStateTickReader({
      readStore: query => deps.readClosedBars(query),
      readMacroSeries: (seriesId, fromMs, toMs) => deps.readMacroSeries(seriesId, fromMs, toMs),
      readIndexSource: deps.readIndexSource,
      ...(deps.readPreviousExceeded === undefined ? {} : { readPreviousExceeded: deps.readPreviousExceeded })
      }),
    ...(deps.writeExceeded === undefined ? {} : {
      onEvaluated: ({ tick, exceeded }) => deps.writeExceeded!({ tickBucketStart: tick.tickBucketStart, exceeded })
    })
  })
}
