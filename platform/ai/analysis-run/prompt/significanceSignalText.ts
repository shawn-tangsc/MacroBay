import type { MarketAnalysisReadableNames } from '../contracts/analysisReadableText'
import { readableAnalysisName } from '../contracts/analysisReadableText'
import type { SignificanceSignal } from '../run/significanceChangeMatcher'

/**
 * Renders the gate's trigger reasons as the Chinese sentences the model reads.
 *
 * The signal carries a `titleKey` and a metric id, which are machine names; the model must
 * never be handed those to copy (it once quoted `consensus` and `change-1d-usd` straight into
 * a published conclusion). Everything visible here goes through the readable-name registry.
 *
 * 平台只持形状与渲染机制：词表由调用方注入（产品绑定壳传合并后的分析词表），平台不内置
 * 任何领域词。
 */

export type SignificanceSignalTextLabels = Readonly<Partial<Record<SignificanceSignal['kind'], string>>>

const defaultKindLabels: Readonly<Record<SignificanceSignal['kind'], string>> = Object.freeze({
  'actual-changed': '实际值公布或修正',
  'previous-revised': '前值修正',
  'consensus-changed': '市场预期变化',
  'event-added': '新增高重要性事件',
  // provider 的观测永远不是官方来源，所以这一句里明写"来源未验证"：模型不得把它当官方数值转述。
  'provider-surprise': 'provider 来源的发布显著偏离市场预期（来源未验证，非官方值）'
})

export function describeSignificanceSignal(
  signal: SignificanceSignal,
  names: MarketAnalysisReadableNames,
  labels?: SignificanceSignalTextLabels
): string {
  const kindLabel = labels?.[signal.kind] ?? defaultKindLabels[signal.kind]
  const name = readableAnalysisName(names, 'eventName', signal.titleKey)
  const metric = readableAnalysisName(names, 'metric', signal.metric)
  // 偏离说的是"与预期的距离"，只报实际值等于没说出意外在哪，所以这一支把预期一起写出来。
  if (signal.kind === 'provider-surprise') {
    return `${kindLabel}：${name} 实际值 ${signal.value ?? '（无）'}，市场预期 ${signal.expectedValue ?? '（未公布）'}`
  }
  const movement = signal.kind === 'event-added'
    ? `新增事件「${name}」`
    : `${name} 的${metric}由 ${signal.previousValue ?? '（此前无）'} 变为 ${signal.value ?? '（现无）'}`
  return `${kindLabel}：${movement}`
}

export function describeSignificanceSignals(
  signals: readonly SignificanceSignal[],
  names: MarketAnalysisReadableNames,
  labels?: SignificanceSignalTextLabels
): readonly string[] {
  return signals.map(signal => describeSignificanceSignal(signal, names, labels))
}
