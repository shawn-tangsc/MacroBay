import type { ModuleSignal } from './moduleSignal'
import { signalWindow } from './moduleSignal'
import type { SignalWithWindow } from './moduleSignalRead'

/**
 * 信号读口与「按规则窗口配对」的公共形状（2026-12-19 从产品 `signals/moduleSignalQuery.ts` 上移）。
 *
 * 上移的理由：这是**跨模块的信号底座**（资金、持仓、ETF、日历、市场状态与情报共用一版），
 * 不是任何一个模块的口径；留在产品侧会让能力包无法只依赖共享层。产品侧那个文件改为从
 * 这里再导出，其它信号腿一行不改。
 */

/**
 * The signal reads the dashboard will call, one per leg that can answer today.
 *
 * It owns no rule of its own: it asks the same read the panel asks, so the chip and the mark are
 * computed from one read and cannot describe different buckets.
 */
export type ModuleSignalQuery<ModuleId extends string = string> = Readonly<{
  /**
   * 判定窗口固定 24 小时（用户 2026-11-08 定）：牌子是「现在怎么样」的状态指示，
   * 不跟卡片页签走。图上那些点跟窗口，走的是另一条读取（面板自己的历史查询）。
   */
  query: (input: Readonly<{ asOf: string }>) => Promise<readonly SignalWithWindow<ModuleId>[]>
}>

/**
 * One leg's producer.
 *
 * The public query holds a list of these rather than a per-module tree, so a new leg is an
 * addition to that list and not a change to the shape the page reads.
 */
export type ModuleSignalProducer<ModuleId extends string = string> = ModuleSignalQuery<ModuleId>

/**
 * Pairs each signal with the window its own rule read.
 *
 * The scan never invents a window: a signal whose cadence cannot express the rule's amount is
 * dropped rather than queued under a default, because a default is how the window silently stops
 * matching the rule that produced it.
 */
export function withRuleWindow<ModuleId extends string>(
  signals: readonly ModuleSignal<ModuleId>[],
  amount: number
): readonly SignalWithWindow<ModuleId>[] {
  return signals.flatMap((signal) => {
    const window = signalWindow(signal.cadence, amount)
    return window ? [{ signal, window }] : []
  })
}
