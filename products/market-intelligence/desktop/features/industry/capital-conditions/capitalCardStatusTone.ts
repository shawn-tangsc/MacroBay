import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import type { DashboardCapitalConditionsState } from './capitalConditionsModel'
import type { SourceCellOff } from '../shared/sourceCellOff'

/**
 * 未羊这张卡的警告灯档位：**按这张卡依赖的源通不通算**（用户 2026-12-09 定，ui-rules §5）。
 *
 * 这张卡依赖两个源——稳定币、BTC/ETH ETF。卡面有三块读数：稳定币两行、ETF 两行、
 * 市场资金流图。资金流图由稳定币日流和 ETF 两支合起来画，**不是第三个源**：它缺数只说明这张图
 * 这一格现在是空的，不说明哪个源死了。
 *
 * 四档判据（顺序即优先级，先命中的先赢）：
 * 1. `bad`：两个源**都调不通**（各自整块读数缺席）。只有一个源不通不是红；
 * 2. `muted`：整卡的源都没接/没启用（读者自己关掉了，或宿主根本没接）——没有可判断的源；
 * 3. `warn`：还有一格不是新读数——一个源不通、任一格没接/没启用、只读到一半、或留下的是旧数；
 * 4. `ok`：两个源都通、三块都是这一轮的读数。
 *
 * 为什么把判据放在这里而不是写在 JSX 里：三块的状态由三处不同来源给出，写进组件就会出现
 * 「这块改了、那块没改」的两份口径；这个函数是纯的，用例可以逐个组合钉死。
 */
export type CapitalCardBlockState =
  /** 读到了、且是这一轮的读数。 */
  | 'reading'
  /** 有读数，但那是上一次成功读取留下的（失败重读后保留的旧值）。 */
  | 'stale'
  /** 只读到一部分：一支有一支没有、或窗口天数不够——不是失败，是降级。 */
  | 'partial'
  /** 这一块这次没读到（含整块读数缺席）。 */
  | 'failed'
  /** 读者自己关掉了这一格的源。 */
  | 'disabled'
  /** 宿主判定这一块没接入。这张卡今天判不出这一态（源是固定条目），留着给以后有数据层事实时用。 */
  | 'unwired'

export type CapitalCardBlocks = Readonly<{
  stablecoin: CapitalCardBlockState
  etf: CapitalCardBlockState
  flows: CapitalCardBlockState
}>

export function capitalCardStatusTone(blocks: CapitalCardBlocks): CardStatusLightTone {
  // 1) 两个源都调不通 → bad。资金流图是两支源的合成物，不单独算「第三个源」。
  if (blocks.stablecoin === 'failed' && blocks.etf === 'failed') return 'bad'
  const states = [blocks.stablecoin, blocks.etf, blocks.flows]
  // 2) 整卡所有源都没接/没启用 → muted（没有可判断的源）
  if (states.every((state) => state === 'disabled' || state === 'unwired')) return 'muted'
  // 3) 还有一格不是这一轮的新读数（不通 / 没接 / 只读一半 / 旧数）→ warn
  if (states.some((state) => state !== 'reading')) return 'warn'
  // 4) 全通且新 → ok
  return 'ok'
}

/**
 * 三块状态从这一处投影：卡头只调用 `capitalCardStatusTone`，不在组件里再写一遍判定。
 *
 * 只投影**有数据态**（`state: 'available'`）：loading/empty/unavailable 是整卡的事，
 * 由调用方直接给 `muted`/`warn`/`bad`，不硬凑成三块。
 */
export function capitalCardBlocks(
  state: Extract<DashboardCapitalConditionsState, { state: 'available' }>,
  availability?: Readonly<{ stablecoin?: SourceCellOff; etf?: SourceCellOff }>
): CapitalCardBlocks {
  const stale = state.stale === true
  const readState = (hasReading: boolean): CapitalCardBlockState =>
    hasReading ? (stale ? 'stale' : 'reading') : 'failed'
  // 稳定币两行：序列缺席就是这一块没读到（不是「确实没有」，那种是源关掉 → disabled）。
  const stablecoin: CapitalCardBlockState = availability?.stablecoin === undefined
    ? readState(state.stablecoinSeries !== undefined)
    : 'disabled'
  // BTC/ETH：整支读不到才是 failed；只缺一支（partial）是降级，不让整张卡变红。
  const etf: CapitalCardBlockState = availability?.etf === undefined
    ? state.etfReading.state === 'unreadable'
      ? 'failed'
      : state.etfReading.state === 'partial'
        ? 'partial'
        : readState(true)
    : 'disabled'
  // 市场资金流：它的源就是 ETF 那一格，格子关掉时这一块一起关。
  const flows: CapitalCardBlockState = availability?.etf === undefined
    ? state.flowHistory === undefined
      ? 'failed'
      : state.flowHistory.state === 'not-yet'
        ? 'partial'
        : readState(true)
    : 'disabled'
  return { stablecoin, etf, flows }
}
