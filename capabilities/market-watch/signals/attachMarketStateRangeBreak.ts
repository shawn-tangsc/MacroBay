import type { SharpMoveIndexSource, SharpMoveLeg } from './marketStateSharpMove'
import { createRangeBreakSignalsQuery } from './marketStateRangeBreak'
import { createRangeBreakTickReader, type RangeBreakTickReaderDeps } from './marketStateRangeBreakReader'
import type { ModuleSignalQuery } from './marketStateSignalContracts'
import type { ClosedBar } from '../cross-asset/binanceCrossAssetClient'

/**
 * 区间突破这条腿的挂载：两个数据入口 → 一次日桶聚合 + 这一拍的收盘 → 信号。
 *
 * 与急动那条腿分开成两处，因为它们要的东西不同：急动要「本拍与上一拍两根收盘」，区间突破要
 * 「过去三个完整日的盘中高低」（另有自己的交易日历）。硬合成一处，两条规则的读数口径迟早会被
 * 谁顺手抄给另一个人。
 *
 * 这里**不判**区间：日怎么切、哪根 K 归哪天、当日桶不进区间、凑不满三个完整日就判不了——
 * 全在市场状态自己的读取口与判据里，一处不复制。
 */
export type MarketStateRangeBreakMountDeps = Readonly<{
  /** 存量的闭合 5 分钟 K。符号由读取口按同一份策略给出；库自己拒收不在准入表里的符号。 */
  readClosedBars: (input: Readonly<{ symbol: string; fromMs: number; toMs: number; asOfMs: number }>) => readonly ClosedBar[]
  /** 这一刻纳指走哪条腿：照抄面板快照的结论，不在这里重算一遍选择逻辑。 */
  readIndexSource: (input: Readonly<{ asOf: string }>) => SharpMoveIndexSource
  /**
   * 状态机的持久状态：上一拍每条腿是否仍在区间外（读）+ 这一拍判完写回。
   *
   * 两个都可不装（老装配、回放脚本）：不装就等于没有上一拍信息，判据按「见到即新」处理。
   * 装了就必须**持久**——放内存的话重启后第一拍会把「一直在外面」误判成新突破。
   */
  readPreviousPassed?: RangeBreakTickReaderDeps['readPreviousPassed']
  writeOutside?: (input: Readonly<{
    tickBucketStart: string
    outside: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
  }>) => void | Promise<void>
}>

export function attachMarketStateRangeBreakSignals(deps: MarketStateRangeBreakMountDeps): ModuleSignalQuery {
  return createRangeBreakSignalsQuery({
    readTick: createRangeBreakTickReader({
      readStore: query => deps.readClosedBars(query),
      readIndexSource: deps.readIndexSource,
      ...(deps.readPreviousPassed === undefined ? {} : { readPreviousPassed: deps.readPreviousPassed })
    }),
    ...(deps.writeOutside === undefined ? {} : {
      onEvaluated: ({ tick, outside }) => deps.writeOutside!({ tickBucketStart: tick.tickBucketStart, outside })
    })
  })
}
