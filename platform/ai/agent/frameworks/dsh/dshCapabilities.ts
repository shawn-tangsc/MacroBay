import type { FrameworkCapabilities } from '../../capabilities/capabilities'

/**
 * 当前 DSH 提供方声明的能力（方案 §3.3）。
 *
 * 这几项目前都有实现：invocation、名册、房间、群任务、互问、频道应答、生帖；
 * 界面按主形态走独立窗口（`standalone-window`）。缺能力时声明 `unsupported` + 具名原因，
 * 不许拿空结果冒充「这次没有」。
 */
export const DSH_CAPABILITIES: FrameworkCapabilities = Object.freeze({
  uiHost: 'standalone-window',
  invocation: Object.freeze({ state: 'supported' }),
  roster: Object.freeze({ state: 'supported' }),
  rooms: Object.freeze({ state: 'supported' }),
  groupTask: Object.freeze({ state: 'supported' }),
  askBot: Object.freeze({ state: 'supported' }),
  answerSource: Object.freeze({ state: 'supported' }),
  postGeneration: Object.freeze({ state: 'supported' })
})
