/**
 * 产品侧绑定壳：显著信号的渲染机制在
 * `platform/ai/analysis-run/prompt/significanceSignalText`（平台只渲染，不认识领域词），
 * 这里把产品合并后的分析词表注入进去；调用方一行不改。
 */
import {
  describeSignificanceSignal as platformDescribeSignificanceSignal,
  describeSignificanceSignals as platformDescribeSignificanceSignals
} from '@platform/ai/analysis-run/prompt/significanceSignalText'
import { analysisModelVocabulary } from './analysisModelVocabulary'
import type { SignificanceSignal } from './significanceChangeMatcher'

export function describeSignificanceSignal(signal: SignificanceSignal): string {
  return platformDescribeSignificanceSignal(signal, analysisModelVocabulary)
}

export function describeSignificanceSignals(signals: readonly SignificanceSignal[]): readonly string[] {
  return platformDescribeSignificanceSignals(signals, analysisModelVocabulary)
}
