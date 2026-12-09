import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

/**
 * 卡头警告灯的四档（用户 2026-12-09：「每张模块卡牌的名字后面都要加上这个警告灯」）。
 *
 * **看行级状态，不看「有没有数据」**——这是这张卡的特殊之处：它是逐行读的（纳指 / 美元 / 黄金 / BTC / ETH），
 * 「有一行读到」不等于「这张卡可信」。四档按优先级判：
 *
 * 1. `bad` —— 任意一行 `unreadable`（读失败），或契约对不上（整表画不出来）；
 * 2. `warn` —— 都读到了，但带的是旧数据（`sourceStatusStale` 给出说明句）；
 * 3. `muted` —— 通道没接，或全行都没启用（读者要做的是去接线/启用，不是等重试）；
 * 4. `ok` —— 其余。
 *
 * 判据放在这里而不是组件里：组件零状态，tone 由调用方算——一张卡一个真相源。
 */
export function crossAssetStatusLightTone(input: Readonly<{
  rowStateOf: (id: string) => string | undefined
  rowIds: readonly string[]
  contractMismatch: boolean
  stale: boolean
  channelUnavailable: boolean
}>): CardStatusLightTone {
  const states = input.rowIds.map(id => input.rowStateOf(id))
  if (states.some(state => state === 'unreadable') || input.contractMismatch) return 'bad'
  if (input.stale) return 'warn'
  const allDisabled = states.length > 0 && states.every(state => state === 'disabled')
  if (input.channelUnavailable || allDisabled) return 'muted'
  return 'ok'
}
