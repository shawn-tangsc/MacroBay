import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

import type { DashboardCapitalConditionsState } from './capitalConditionsModel'
import type { SourceCellOff } from '../shared/sourceCellOff'

/**
 * 未羊这张卡的警告灯档位：**按最坏一块算**（用户 2026-12-09 定）。
 *
 * 这张卡有三块——稳定币两行、BTC/ETH ETF、市场资金流。一块坏不代表整张卡没用，
 * 所以只有「整卡都不可用」才降到 `muted`；「有块没启用/没接」是 `warn`，因为卡里还有别的块在读。
 *
 * 四档判据（顺序即优先级，先命中的先赢）：
 * 1. `bad`：任一块**读失败**（请求失败/被拒/超时/整块读数缺席）——读者最该知道的是「有块拿不到」；
 * 2. `warn`：没有读失败，但有块**没启用**、**没接入**或**只读到一半**（一支有一支没有、窗口不够）——
 *    卡还在工作，但不全；
 * 3. `ok`：三块都读到、且没有一块是旧读数；
 * 4. `muted`：整卡都不可用（三块都没在失败，但也没有一块在读——例如源全关）。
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
  const states = [blocks.stablecoin, blocks.etf, blocks.flows]
  // 1) 任一块读失败 → bad（读者最该知道的是「有块拿不到」）
  if (states.includes('failed')) return 'bad'
  // 2) **整卡都不可用** → muted（三块都没开/没接，卡里没有任何一块在读）
  if (states.every((state) => state === 'disabled' || state === 'unwired')) return 'muted'
  // 3) 没失败、但有不全的块（没启用 / 没接 / 只读一半）→ warn
  if (states.includes('disabled') || states.includes('unwired') || states.includes('partial')) return 'warn'
  // 4) 全都在读、且没有旧读数 → ok；有旧读数 → warn（陈旧的数还是能读，但不该当新数看）
  if (states.every((state) => state === 'reading')) return 'ok'
  if (states.includes('stale')) return 'warn'
  return 'muted'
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
