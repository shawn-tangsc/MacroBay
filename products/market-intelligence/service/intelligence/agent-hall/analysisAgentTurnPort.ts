/**
 * 产品侧 `AgentTurnPort` 适配器（设计 §9.7.2）：把现有 DSH 调用口接成殿的「AI 轮次端口」。
 *
 * 它只做两件事：把 `actorId` 折成 DSH 的角色键（`agentRoles.zodiacKey`），再调
 * `resolveDshRuntimeForRole` → `InvocationPort.invoke`（即 `invokeText` 那条口）。
 * **不写殿行、不留痕**——留痕归转发层（`runAgentTask`）与分段句柄，适配器只管把 AI 跑出来的
 * 文本/用量/失败原样交回去；错误也原样透出，由转发层映射成 fail/stop。
 */
import type { AgentTurnPort, AgentTurnRequest, AgentTurnResult } from '@platform/agent-hall/ai/agentTurn'
import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'

import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { resolveDshRuntimeForRole } from '@platform/ai/analysis-run/run/dshRuntime'

/** 与 `DshAnalysisRuntime` 同形，便于用例注入假运行时。 */
export type AnalysisAgentTurnRuntime = Readonly<{ port: InvocationPort; botId: string }>

export type AnalysisAgentTurnPortDeps = Readonly<{
  /** 缺省走产品真实入口 `resolveDshRuntimeForRole`；用例替换它来验证转发。 */
  resolveRuntime?: (roleKey: string) => Promise<AnalysisAgentTurnRuntime | undefined>
  /** 一次轮次的超时（缺省与 DSH 作者同一档：10 分钟）。 */
  timeoutMs?: number
  now?: () => number
}>

const DEFAULT_TIMEOUT_MS = 600_000

/** 执行者 actorId → DSH 角色键（`zodiac-rat` → `market-state`）；认不出就把原键当角色键试，不猜别的。 */
function roleKeyOf(actorId: string): string {
  const role = agentRoles.find((entry) => entry.agentId === actorId)
  return role?.zodiacKey ?? actorId
}

export function createAnalysisAgentTurnPort(deps: AnalysisAgentTurnPortDeps = {}): AgentTurnPort {
  const resolveRuntime = deps.resolveRuntime ?? ((roleKey: string) => resolveDshRuntimeForRole(roleKey))
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const now = deps.now ?? (() => Date.now())
  const turns = new Map<string, number>()

  const run = async (request: AgentTurnRequest): Promise<AgentTurnResult> => {
    const roleKey = roleKeyOf(request.actorId)
    const runtime = await resolveRuntime(roleKey).catch(() => undefined)
    // 运行时取不到：抛出带名字的错误（与今天 `model-not-ready` 同一个词），由转发层映射成 fail。
    if (runtime === undefined) throw new Error('model-not-ready')
    const turn = (turns.get(request.workKey) ?? 0) + 1
    turns.set(request.workKey, turn)
    // 端口只抛「连调用都没发出去」这一类，错误原样透出——不在这里吞掉或改写。
    const result = await runtime.port.invoke({
      botId: runtime.botId,
      idempotencyKey: `agent-turn:${request.workKey}:${turn}`,
      text: request.goal,
      timeoutMs: request.timeoutMs ?? timeoutMs,
      ...(request.signal === undefined ? {} : { signal: request.signal })
    })
    if (result.outcome.state !== 'completed') {
      const code = result.outcome.state === 'timeout' ? 'timeout'
        : result.outcome.state === 'unavailable' ? 'model-not-ready'
          : result.outcome.state === 'failed' && result.outcome.code === 'dsh-not-ready' ? 'model-not-ready'
            : 'provider-error'
      throw new Error(code)
    }
    // 用量能读到就带回去：DSH 的 `readProgress().usage` 是**文本字符数**（§9.11），
    // 只映射成 `outputChars`，绝不冒充 token；一次成功调用算 1。
    const progressReader = (runtime.port as { readProgress?: (runId: string) => Promise<Readonly<{ usage: number | null }> | undefined> }).readProgress
    const progress = progressReader === undefined ? undefined : await progressReader(result.runId).catch(() => undefined)
    const outputChars = typeof progress?.usage === 'number' && Number.isFinite(progress.usage) && progress.usage >= 0
      ? progress.usage
      : undefined
    return Object.freeze({
      text: result.outcome.text,
      usage: Object.freeze({
        calls: 1,
        ...(outputChars === undefined ? {} : { outputChars })
      }),
      detailRef: Object.freeze({ runId: result.runId, botId: runtime.botId, roleKey, turn, at: String(now()) })
    })
  }

  return Object.freeze({ run })
}
