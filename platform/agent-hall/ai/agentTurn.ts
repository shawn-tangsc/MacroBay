/**
 * AI 轮次端口（设计 §9.7.2）：殿只管留痕，**不管模型与框架**。
 *
 * 谁来实现：装配处把现有的 agent 会话轮次接进来（DSH / askBot 那一层）。
 * 转发层拿到的只有结果（正文、用量、正文指针）与两类回调（中途步骤、子派发），
 * 不认识 provider、模型名、工具清单。
 */
import type { AgentTurnUsage } from './agentTurnUsage'

export type { AgentTurnUsage } from './agentTurnUsage'

export type AgentStep = Readonly<{ labelKey: string; payload?: Readonly<Record<string, unknown>> }>

/** 一次子派发：转发层据此写 handoff（+ 接手方 start），这是交接唯一看得见的入口。 */
export type AgentSubDispatch = Readonly<{ to: string; goal: string; labelKey: string }>

export type AgentTurnRequest = Readonly<{
  actorId: string
  workKey: string
  goal: string
  signal?: AbortSignal
  timeoutMs?: number
  /** 中途步骤（有就写 update，没有就不写）。 */
  onStep?: (step: AgentStep) => void
  /** 子派发（转发层只有通过这个回调才看得见）。 */
  onDispatch?: (dispatch: AgentSubDispatch) => void
}>

export type AgentTurnResult = Readonly<{
  text: string
  /** 结构化用量（§9.11）：token 三项 + calls + outputChars；拿不到 token 就留空，不拿字数冒充。 */
  usage?: AgentTurnUsage | null
  detailRef?: Readonly<Record<string, unknown>>
}>

export type AgentTurnPort = Readonly<{
  run: (request: AgentTurnRequest) => Promise<AgentTurnResult>
}>

let port: AgentTurnPort | undefined

export function configureAgentTurn(next: AgentTurnPort): void {
  port = next
}

export function agentTurn(): AgentTurnPort {
  if (port === undefined) throw new Error('agent-hall: agent turn port is not configured')
  return port
}

/** 仅供测试：清掉端口（模块级状态）。 */
export function resetAgentTurnForTests(): void {
  port = undefined
}
