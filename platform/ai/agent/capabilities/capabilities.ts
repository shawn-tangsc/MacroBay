/**
 * agent 框架提供方的**能力声明**类型（方案 §3.3）。
 *
 * 一家框架能做什么，由提供方在注册表里声明成这三档之一；
 * 产品拿到 `unsupported` 后自己决定降级文案，门面不替它编人话；
 * 适配层不许用别的实现模拟缺失能力（没有房间就不能用私聊拼群）。
 */
export const AGENT_CAPABILITY_IDS = [
  'invocation',
  'roster',
  'rooms',
  'groupTask',
  'askBot',
  'answerSource',
  'postGeneration'
] as const

export type AgentCapabilityId = (typeof AGENT_CAPABILITY_IDS)[number]

export type CapabilitySupport =
  | Readonly<{ state: 'supported' }>
  | Readonly<{ state: 'unsupported'; reason: 'not-in-framework' | 'not-implemented' }>
  | Readonly<{ state: 'partial'; missing: readonly string[] }>

/** 主形态：自带 UI 的独立窗口；headless 只是可选能力声明。 */
export type AgentUiHost = 'standalone-window' | 'none'

export type FrameworkCapabilities = Readonly<{
  uiHost: AgentUiHost
  invocation: CapabilitySupport
  roster: CapabilitySupport
  rooms: CapabilitySupport
  groupTask: CapabilitySupport
  askBot: CapabilitySupport
  answerSource: CapabilitySupport
  postGeneration: CapabilitySupport
}>
