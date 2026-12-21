import type { IntelligenceRuntimePorts } from './newsSentimentSnapshotContext'
import { configureNewsSentimentProductId } from '../news-sentiment/newsSentimentIdentity'

/**
 * intelligence 能力运行时端口的唯一持有处（§4.1.14 C / §4.1.15 W2）。
 *
 * 产品/平台装配在启动时经 `configureIntelligenceRuntime(ports)` 注入一次；`buildSnapshot`
 * 与 `buildWorkRecord` 读同一份端口（后者只取 `reads.newsJudgementOf`）。抽成独立模块只为让
 * 两个钩子不必互相 import，也不把快照依赖带进工作记录用例。
 */
let configuredRuntime: IntelligenceRuntimePorts | undefined

/** 产品/平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureIntelligenceRuntime(ports: IntelligenceRuntimePorts | undefined): void {
  configuredRuntime = ports
  configureNewsSentimentProductId(ports?.productId)
}

export function intelligenceRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

/** 已配置的运行时（未配置返回 undefined）；同包钩子只读端口，不自己配置。 */
export function configuredIntelligenceRuntime(): IntelligenceRuntimePorts | undefined {
  return configuredRuntime
}
