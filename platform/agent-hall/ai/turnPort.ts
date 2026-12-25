/**
 * 产品侧 `AgentTurnPort` 适配器（设计 §9.7.2）：把现有 DSH 调用口接成殿的「AI 轮次端口」。
 *
 * 它只做两件事：把 `actorId` 折成调用方注入的角色键，再调
 * `resolveAnalysisAuthorRuntime` → `InvocationPort.invoke`（即 `invokeText` 那条口）。
 * **不写殿行、不留痕**——留痕归转发层（`runAgentTask`）与分段句柄，适配器只管把 AI 跑出来的
 * 文本/用量/失败原样交回去；错误也原样透出，由转发层映射成 fail/stop。
 */
import type { AgentTurnPort, AgentTurnRequest, AgentTurnResult } from '@platform/agent-hall/ai/agentTurn'
import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'

import { resolveAnalysisAuthorRuntime, startFreshPartBeforeTask } from '@platform/ai/agent/capabilities/runtime'

/** 与 `AnalysisInvocationRuntime` 同形，便于用例注入假运行时。 */
export type AgentTurnRuntime = Readonly<{ port: InvocationPort; botId: string }>

export type AgentTurnPortDeps = Readonly<{
  /** 缺省走平台真实入口 `resolveAnalysisAuthorRuntime`；用例替换它来验证转发。 */
  resolveRuntime?: (roleKey: string) => Promise<AgentTurnRuntime | undefined>
  /** 执行者 actorId → 角色键；缺省按 actorId 原值。 */
  roleKeyOf?: (actorId: string) => string
  /** 一次轮次的超时（缺省与 DSH 作者同一档：10 分钟）。 */
  timeoutMs?: number
  now?: () => number
}>

const DEFAULT_TIMEOUT_MS = 600_000

export function createAgentTurnPort(deps: AgentTurnPortDeps = {}): AgentTurnPort {
  const resolveRuntime = deps.resolveRuntime ?? ((roleKey: string) => resolveAnalysisAuthorRuntime(roleKey))
  const roleKeyOf = deps.roleKeyOf ?? ((actorId: string) => actorId)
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
    // 每次任务开始前先换一段干净 part（用户 2026-12-24：所有智能体任务，没有特例）；
    // 同一 workKey 的多轮共用这一段，下一单（新 workKey）再换。换段失败不落旧 part（用户 2026-12-25）。
    const fresh = await startFreshPartBeforeTask({
      port: runtime.port,
      botId: runtime.botId,
      runId: request.workKey,
      ...(request.signal === undefined ? {} : { signal: request.signal })
    })
    if (fresh.state === 'failed') throw new Error(`fresh-part-failed:${fresh.code ?? 'unknown'}`)
    // 端口只抛「连调用都没发出去」这一类，错误原样透出——不在这里吞掉或改写。
    const result = await runtime.port.invoke({
      botId: runtime.botId,
      ...(fresh.sessionId === undefined ? {} : { sessionId: fresh.sessionId }),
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
