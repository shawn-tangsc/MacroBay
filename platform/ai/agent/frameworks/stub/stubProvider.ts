import type { FrameworkCapabilities } from '../../capabilities/capabilities'
import type { AgentFrameworkProvider } from '../index'

/**
 * 测试用假提供方（方案 §6 S4）：证明「换 provider 不改产品与壳」的接缝成立。
 *
 * 它不是第二个真框架，也不证明任何框架都能接；真实缺口清单在接入第二个真框架时
 * 才写正式契约（S5）。这里刻意声明 `rooms: unsupported` 与 `uiHost: 'none'`，
 * 让缺口可见、且没有代码试图用别的方式拼群或硬开空窗口。
 */
export const STUB_CAPABILITIES: FrameworkCapabilities = Object.freeze({
  uiHost: 'none',
  invocation: Object.freeze({ state: 'unsupported', reason: 'not-implemented' }),
  roster: Object.freeze({ state: 'unsupported', reason: 'not-implemented' }),
  rooms: Object.freeze({ state: 'unsupported', reason: 'not-in-framework' }),
  groupTask: Object.freeze({ state: 'unsupported', reason: 'not-implemented' }),
  askBot: Object.freeze({ state: 'unsupported', reason: 'not-implemented' }),
  answerSource: Object.freeze({ state: 'unsupported', reason: 'not-implemented' }),
  postGeneration: Object.freeze({ state: 'unsupported', reason: 'not-implemented' })
})

export const STUB_PROVIDER: AgentFrameworkProvider = Object.freeze({
  id: 'stub',
  label: 'Stub (test)',
  capabilities: STUB_CAPABILITIES
})
