import { fillLabelParams } from '@platform/ui/components/textKeyParams'

import type { CrossAssetSourceState, CrossAssetStatusLightInput } from './crossAssetStatusLightTone'
import { crossAssetCardSourceStates } from './crossAssetStatusLightTone'
import { macroReadingStale } from './crossAssetFreshness'
import { crossAssetTextKeys } from './crossAssetTextKeys'

/**
 * 卡头警告灯那句说明：**只由这张卡自己的源状态说，不给整档一句通用话**（Chief 2026-12-12）。
 *
 * 平台 `ui.cardStatus.hint.warn` 是给所有卡共用的一句「这项数据可能不是最新的，或已降级读取」——
 * 它把三件不同的事折进一句：**实时报价流没连上**、**读数偏旧**、**降级读取**。读者读到「可能不是
 * 最新的」时分不清是哪一件，也不知道该去连流、等更新、还是换来源。
 *
 * 这里按**各自独立的判据**分句：
 * - 实时报价：不进灯，也不进这句——它只影响「最新」那一格，卡上有它自己那行（未连接 / 已过期）
 *   与「最新」格自己的空值（`priceOf` 印 `—`），见 `CrossAssetLiveBadge`；
 * - 读数偏旧：宏观腿的读数超过阈值 `macroReadingStale` → 「部分读数偏旧 · 截至 {time}」；
 * - 来源没通 / 没接：逐行源状态。
 *
 * 优先级：不通 > 没接 > 偏旧。灯的四档与这里同源（都读 `crossAssetCardSourceStates`），
 * 所以句子与颜色不会各说一套。
 */
export type CrossAssetStatusHintKeys = Readonly<{
  allUnreachable: string
  allNotConnected: string
  partialUnreadable: string
  partialNotConnected: string
  partialStale: string
}>

export function crossAssetStatusHint(input: Readonly<{
  tone: 'ok' | 'warn' | 'bad' | 'muted'
  states: readonly CrossAssetSourceState[]
  /** 判「偏旧」的那个时刻已经按读者时区格式化好；没有偏旧的腿就不传。 */
  staleAt?: string
  keys: CrossAssetStatusHintKeys
  resolveText: (key: string) => string
}>): string | undefined {
  // 绿与灰不给话：绿是「都通且新」，灰是「还没有可判断的源」——两句都没有信息可加。
  if (input.tone === 'ok' || input.tone === 'muted') return undefined
  const settled = input.states.filter(state => state !== 'loading')
  if (settled.length === 0) return undefined
  const resolve = (key: string) => input.resolveText(key)
  if (input.tone === 'bad' || settled.every(state => state === 'unreachable')) return resolve(input.keys.allUnreachable)
  const notConnected = settled.filter(state => state === 'not-connected').length
  if (notConnected === settled.length) return resolve(input.keys.allNotConnected)
  if (settled.some(state => state === 'unreachable')) return resolve(input.keys.partialUnreadable)
  if (input.staleAt !== undefined && settled.some(state => state === 'stale')) {
    return fillLabelParams(resolve(input.keys.partialStale), { time: input.staleAt })
  }
  if (notConnected > 0) return resolve(input.keys.partialNotConnected)
  return undefined
}

export const crossAssetStatusHintKeys: CrossAssetStatusHintKeys = Object.freeze({
  allUnreachable: crossAssetTextKeys.statusHintAllUnreachable,
  allNotConnected: crossAssetTextKeys.statusHintAllNotConnected,
  partialUnreadable: crossAssetTextKeys.statusHintPartialUnreadable,
  partialNotConnected: crossAssetTextKeys.statusHintPartialNotConnected,
  partialStale: crossAssetTextKeys.statusHintPartialStale
})

/**
 * 从**同一份灯输入**直接算这句说明：源状态与「偏旧的时刻」都只在这里取，面板不再自己拆。
 *
 * 抽出来的理由与这个文件存在的理由相同：面板顶到 500 行硬线；判据也本来就该跟灯同源。
 */
export function crossAssetStatusHintOf(
  light: CrossAssetStatusLightInput,
  input: Readonly<{
    tone: 'ok' | 'warn' | 'bad' | 'muted'
    /** 读者时区的时刻格式化：偏旧的腿用它说「截至几点」。 */
    formatTime: (value: string, precision: 'second') => string
    resolveText: (key: string) => string
  }>
): string | undefined {
  const stale = light.macroReadings.find(reading => macroReadingStale(reading, light.macroAsOfMs))
  return crossAssetStatusHint({
    tone: input.tone,
    states: crossAssetCardSourceStates(light),
    ...(stale === undefined ? {} : { staleAt: input.formatTime(new Date(stale.atMs).toISOString(), 'second') }),
    keys: crossAssetStatusHintKeys,
    resolveText: input.resolveText
  })
}
