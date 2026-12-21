import type { NotificationSubmitRequest } from '../contracts/notificationContracts'

/**
 * 两条新异常事件的**生产者判定**（用户 2026-12-11 要「AI 模型调用失败」「接口调用失败」）。
 *
 * 只有一件事在这里：**什么样的失败值得发一条通知**。接在调用点的是它，
 * 不是「所有错误都报一遍」——那会把中心灌满网络噪声，正是用户抱怨的那种。
 *
 * 口径（Chief 2026-12-11 定，照此实现）：
 * - 只在**最终失败**时发：重试中间、超时重试中间都不发；
 * - 鉴权失败、额度不足有各自的专门事件，不重复报这条；
 * - 空输出算失败（模型给了壳子没有内容）；
 * - 接口侧：网络错误 / 超时 / 非 2xx / 内容不可解析算失败；「没有新内容」不算；
 * - 一条链路一天一条、次数累加（由去重键保证，键里带日期）；
 * - 文案只用显示名，不印端点、密钥、状态码。
 */
/**
 * 两条事件的声明都带 `requiresUserAction: true`：提交计划器要求至少一个动作，动作还必须
 * 有名字、有应用内落点（`kind: 'open'` 才会被中心画成按钮）。模型调用失败去模型设置查
 * 供应商与模型；接口调用失败去基础设置查代理。两者都用平台通用动作文案「去设置」。
 */
const MODEL_SETTINGS_DEEPLINK = { scope: 'platform' as const, settingsSectionId: 'models' }
const PREFERENCES_DEEPLINK = { scope: 'platform' as const, settingsSectionId: 'preferences' }

export type ModelCallFailureKind = 'no-result' | 'empty-output' | 'auth' | 'quota'
export type InterfaceFailureKind = 'network' | 'timeout' | 'non-2xx' | 'unparseable' | 'no-new-content'

export type ModelCallFailure = {
  /** 最终结论：这次调用链是否已经放弃（重试与超时都结束）。 */
  final: boolean
  kind: ModelCallFailureKind
  /** 显示名：供应商名与模型名（不印端点）。 */
  provider: string
  model: string
}

export type InterfaceFailure = {
  final: boolean
  kind: InterfaceFailureKind
  /** 人话的接口名（不印 URL、不印状态码）。 */
  endpoint: string
}

/** 这条模型调用失败要不要发？ */
export function shouldReportModelCallFailure(input: ModelCallFailure): boolean {
  if (!input.final) return false
  // 鉴权与额度是各自已有的事件，重复报只会让读者以为「模型坏了」。
  if (input.kind === 'auth' || input.kind === 'quota') return false
  return input.provider.trim() !== '' && input.model.trim() !== ''
}

/** 这条接口失败要不要发？ */
export function shouldReportInterfaceFailure(input: InterfaceFailure): boolean {
  if (!input.final) return false
  // 「正常返回但没有新内容」不是失败：数据源安静是常态。
  if (input.kind === 'no-new-content') return false
  return input.endpoint.trim() !== ''
}

export function modelCallFailureRequest(input: ModelCallFailure & { occurredAt: string }): NotificationSubmitRequest | null {
  if (!shouldReportModelCallFailure(input)) return null
  return {
    eventTypeId: 'platform.ai.model-call-failed',
    // 键里带日期：同一条链路一天一条、次数累加（合并由平台做，这里不自己数）。
    dedupeVars: { builder: 'template', vars: { service: input.provider, date: input.occurredAt.slice(0, 10) } },
    // 标题模板是 `AI 模型调用失败：{service?}`：参数名必须与模板槽一致，否则供应商名被整格丢掉。
    titleParams: { service: input.provider },
    bodyParams: { model: input.model },
    actions: [{
      id: 'open-model-settings',
      labelKey: 'notification.action.open-settings',
      kind: 'open',
      deeplink: MODEL_SETTINGS_DEEPLINK
    }],
    occurredAt: input.occurredAt
  }
}

export function interfaceFailureRequest(input: InterfaceFailure & { occurredAt: string }): NotificationSubmitRequest | null {
  if (!shouldReportInterfaceFailure(input)) return null
  return {
    eventTypeId: 'platform.interface.call-failed',
    dedupeVars: { builder: 'template', vars: { endpoint: input.endpoint, date: input.occurredAt.slice(0, 10) } },
    titleParams: { endpoint: input.endpoint },
    actions: [{
      id: 'open-network-settings',
      labelKey: 'notification.action.open-settings',
      kind: 'open',
      deeplink: PREFERENCES_DEEPLINK
    }],
    occurredAt: input.occurredAt
  }
}
