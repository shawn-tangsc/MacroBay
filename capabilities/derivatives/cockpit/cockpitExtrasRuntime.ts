import type { CockpitStore } from '../store/cockpitStore'
import { readCockpitExtras } from './cockpitExtrasRead'

/**
 * 抽屉三块读口的装配（2026-12-09）。
 *
 * 抽出来的唯一理由是**装配根已顶到体积上限**：那三行放进 `intelligenceModuleRuntimes.ts`
 * 就会把文件推过线，而基线不许调、钩子不许跳。这一层只做「用哪个库、挂成什么形状」，不含逻辑。
 *
 * 三块全部读库、零网络，进页面读一次；不轮询、不加定时器。
 */
export function createCockpitExtrasQuery(
  store: CockpitStore | undefined
): ((input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<unknown>) | undefined {
  if (store === undefined) return undefined
  return (input) => readCockpitExtras(input, store)
}
