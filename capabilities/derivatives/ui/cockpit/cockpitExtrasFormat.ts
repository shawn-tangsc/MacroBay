import type { CockpitExtraState } from './cockpitExtraData'
import type { CockpitDrawerText } from './cockpitText'

/**
 * 抽屉三块（爆仓历史柱 / 实时爆仓列表 / 巨鲸持仓）共用的两个格式化器与三态判定。
 *
 * 从 `CockpitDrawerExtras.tsx` 抽出来只为一件事：柱图要加纵轴刻度与悬停浮层，
 * 那个文件会因此越过 500 行；格式化器跟着柱图搬出去，其余两块从同一处 import，
 * 不复制第二份（金额两种写法就是「$551,858 与 $1.4M 混着出现」那次的根因）。
 */
/**
 * 金额只有这一种写法：K / M / B 三档，一律一位小数。
 * 真机 2026-12-09：列表里 `$551,858` 与 `$1.4M` 混着出现，读者得自己换算才知道谁大。
 */
export const usd = (value: number): string => {
  const absolute = Math.abs(value)
  if (absolute >= 1e9) return `$${(absolute / 1e9).toFixed(1)}B`
  if (absolute >= 1e6) return `$${(absolute / 1e6).toFixed(1)}M`
  if (absolute >= 1e3) return `$${(absolute / 1e3).toFixed(1)}K`
  return `$${Math.round(absolute)}`
}

export const base = (value: number): string => value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : value.toFixed(0)

export function stateLine<T>(state: CockpitExtraState<readonly T[]>, text: CockpitDrawerText): string | null {
  if (state.state === 'available') return null
  return state.state === 'empty' ? text.extrasEmpty : text.notConnected
}

/**
 * 壳的时刻格式（`12-09 20:30 GMT+8` 那种）→ 图上横轴要的 `MM-DD HH:mm`：
 * 去年份与时区（时区在段头写一次就够），只留读者一眼能排先后那几位。
 * 认不出形状就原样返回，不猜。
 */
export function shortClock(formatted: string): string {
  // 先认带年份的完整时刻（`2026-12-11 21:30 GMT+8`）：不加这一步，正则会把「2026-12」的前两位
  // 当成月份，轴上印出 `26-12 21:30`（用户 2026-12-11 真机看到的正是这个）。
  const full = formatted.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/)
  if (full !== null) return `${full[2]}-${full[3]} ${full[4]}`
  const short = formatted.match(/(\d{2})-(\d{2}).*?(\d{2}:\d{2})/)
  return short === null ? formatted : `${short[1]}-${short[2]} ${short[3]}`
}
