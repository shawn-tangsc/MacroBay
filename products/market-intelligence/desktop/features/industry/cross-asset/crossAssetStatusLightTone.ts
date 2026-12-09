import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'
import type { MacroMarketSnapshotReading } from '../../../../contracts/macro/macroMarketSnapshotContracts'
import { macroReadingStale } from './crossAssetFreshness'
import { crossAssetMacroReading, isCrossAssetMacroRow } from './crossAssetStatusRegistry'

/**
 * 卡头警告灯的四档（用户 2026-12-09 定，ui-rules §5）。**灯说的是「这张卡依赖的源通不通」，
 * 不是「这一次读数有没有失败」**：
 *
 * 1. `bad`   —— 这张卡依赖的源**全部**调不通（一个通的都没有）；
 * 2. `muted` —— 整卡所有源都没接 / 没启用（读者自己关掉了，或宿主根本没接）：没有可判断的源；
 * 3. `warn`  —— 至少一条源不通、未接或带的是旧数据（源通、数滞后），但不是全不通；
 * 4. `ok`    —— 所有源都通、数据是新的。
 *
 * 「源」= 市场状态表里的五行：三条行情线（指数 / BTC / ETH，走跨资产快照这一路）与两条宏观腿
 * （美元 / 黄金，走宏观快照这一路）。所以契约对不上时只是那三行不通，宏观两条腿照常读数就该是黄——
 * **按源算，不看到一个失败就判红**。
 *
 * 判定只在这一个纯函数里；卡面只把事实传进来，不各判一套。
 */
export type CrossAssetSourceState = 'reading' | 'stale' | 'unreachable' | 'not-connected' | 'loading'

export type CrossAssetStatusLightInput = Readonly<{
  /** 市场状态表的五行（`resolveCrossAssetStatusRows` 的结果：读到了 / 确实没接 / 那一路还在读）。 */
  rows: readonly Readonly<{ id: string; state: 'connected' | 'planned' | 'loading' }>[]
  /** 行级格状态：`disabled` = 没接 / 没启用；`unreadable` = 这一行的源状态读不到。 */
  rowStateOf: (id: string) => 'disabled' | 'unreadable' | undefined
  /** 跨资产快照这一路：读到 / 还在读 / 读不到（含契约对不上）。 */
  snapshot: 'reading' | 'loading' | 'unreachable'
  /** 指数这一行两路都没有 K 线：它画的是「未接入」，不是一条读到的行情。 */
  indexUnavailable: boolean
  /** 报价来源留着的是上一次成功的读数（停更 / 重读失败）。 */
  quotesStale: boolean
  /** 宏观快照这一路读不到（没有有效答复）。 */
  macroUnreachable: boolean
  /** 宏观快照里的读数：美元与黄金两条腿由它判「读到 / 被拒 / 偏旧」。 */
  macroReadings: readonly MacroMarketSnapshotReading[]
  /** 宏观快照自己的时刻（判一条读数偏旧的时钟）。 */
  macroAsOfMs?: number
}>

/** 五行各自折算成一条源状态；灯只认这五条，不认「哪一格这次画空了」。 */
export function crossAssetCardSourceStates(input: CrossAssetStatusLightInput): readonly CrossAssetSourceState[] {
  return input.rows.map(row => {
    // 格级状态先判：读者自己关掉的格不是「源挂了」，报成红就会让人去查网络。
    const cell = input.rowStateOf(row.id)
    if (cell === 'disabled') return 'not-connected'
    if (cell === 'unreadable') return 'unreachable'
    if (row.state === 'loading') return 'loading'
    if (isCrossAssetMacroRow(row.id)) {
      // 美元 / 黄金由宏观快照供数：那一路读不到是「不通」，读完了确实没有才是「未接」。
      if (row.state === 'planned') return input.macroUnreachable ? 'unreachable' : 'not-connected'
      const reading = crossAssetMacroReading(input.macroReadings, row.id)
      if (reading?.sourceFailure !== undefined) return 'unreachable'
      return macroReadingStale(reading, input.macroAsOfMs) ? 'stale' : 'reading'
    }
    // 指数 / BTC / ETH 由跨资产快照供数：那一路读不到时这三行才是不通，还在读就等它。
    if (input.snapshot === 'unreachable') return 'unreachable'
    if (input.snapshot === 'loading') return 'loading'
    if (row.id === 'index' && input.indexUnavailable) return 'not-connected'
    return input.quotesStale ? 'stale' : 'reading'
  })
}

export function crossAssetStatusLightTone(input: CrossAssetStatusLightInput): CardStatusLightTone {
  // 还没结算的源不参与判定：加载不是错误，也不是「未启用」。
  const states = crossAssetCardSourceStates(input).filter(state => state !== 'loading')
  // 一条都没结算：不下结论（沿用今天：不示红黄）。
  if (states.length === 0) return 'ok'
  // 1) 全不通 → 红。一个通的都没有才算。
  if (states.every(state => state === 'unreachable')) return 'bad'
  // 2) 整卡都没接 / 没启用 → 灰（读者要做的是去接线，不是等重试）。
  if (states.every(state => state === 'not-connected')) return 'muted'
  // 3) 全通且新 → 绿。
  if (states.every(state => state === 'reading')) return 'ok'
  // 4) 其余：部分不通 / 部分未接 / 旧数据 → 黄。
  return 'warn'
}
