import type { AgentRuntimeToolInvocation } from '@platform/ai/agent-platform/runtime/runtimeTypes'
import type { DshInvocationOutcome } from '@platform/ai/agent/frameworks/dsh/dshInvocationOutcome'
import type { DshInvocationPort } from '@platform/ai/agent/frameworks/dsh/dshInvocationPort'

import type { DailyBriefAgentRunner } from './dailyBriefAgentRunner'

/**
 * 日报生成走 DSH 卯兔会话（用户 2026-12-05：换调用点，不加开关，回退靠 revert 那一笔）。
 *
 * **为什么不实现 `DailyBriefEditorSessionPort`**：那个口的 `send` 返回 `AgentChatRuntimeResult`，
 * 里面要 `AgentStoreState` 与两个 `AgentSessionMessageEntity`——那是**产品侧 agent store 的形状**。
 * 为了让类型过而去伪造 store 记录，会把「日报会话不进读者列表」「按 runId 幂等」两条一起搞坏。
 * 所以换的是**上一层**：`DailyBriefAgentRunner` 只要 `assistantText + toolInvocations`，
 * DSH 的 `output.text` + 工具步骤正好是这两样；下游（六块校验、失败归因、存库、推送、海报）一行不改。
 *
 * 身份与幂等：同一期同语言用**固定的 Idempotency-Key**（`briefing:<date>:<periodId>:<locale>:<turn>`），
 * 重试时同一个 key 会命中原 run（`replayed`），端口自己保证同 session 串行。
 *
 * 终态：沿用端口那条**已标注的降级判据**（host 桥 `chat` 没有「跑完没有」的字段），
 * 端口每次走降级都会打 `dsh-terminal-heuristic`——这不许在本层吞掉。
 */
export type DshBriefTrace = Readonly<{
  botId: string
  runId: string
  mode: 'terminal' | 'queued'
  replayed: boolean
  /** 这一跳是第几轮（start 为 1，纠正轮递增）；用来对应「会话里第几次发言」。 */
  turn: number
  editionDate: string
  periodId: string
  locale: 'zh-CN' | 'en-US'
}>

export type DshBriefRunnerDeps = Readonly<{
  /** 固定端口（测试/已接线时）。真正装配用下面的 `resolveRuntime`。 */
  port?: DshInvocationPort
  /** 卯兔的**真实 bot/session id**（角色键不是 id；解析不到就别发请求）。 */
  botId?: string
  /**
   * 每次用之前拿 `{port, botId}`：装配点从这里取 DSH 端口（内部应按需拉起 DSH）。
   * 拿不到就是 `dsh-unavailable`——**不静默退回旧链路**（旧代码保留，回退靠 revert）。
   */
  resolveRuntime?: () => Promise<Readonly<{ port: DshInvocationPort; botId: string }> | undefined>
  /** 业务给的总超时（日报 300–600s），端口不设默认。 */
  timeoutMs: number
  /** 落 trace：`daily_briefing_attempts.trace_json` 由调用方写（这里只交数据）。 */
  onTrace?: (trace: DshBriefTrace) => void
}>

/** 端口四态 → runner 的三态（失败原因一律具名，不吞）。 */
function stoppedOf(outcome: DshInvocationOutcome): Readonly<{ stopped?: true; stoppedReason?: 'failed'; failureCode?: string; failureDetail?: string }> {
  if (outcome.state === 'completed') return {}
  if (outcome.state === 'running' || outcome.state === 'waiting-human') {
    // 端口不该把「还在跑」交回来；真交回来就是超时那一档，照失败处理并说清是哪一档。
    return { stopped: true, stoppedReason: 'failed', failureCode: 'dsh-run-timeout', failureDetail: 'still-running' }
  }
  if (outcome.state === 'timeout') return { stopped: true, stoppedReason: 'failed', failureCode: 'dsh-run-timeout' }
  if (outcome.state === 'unavailable') return { stopped: true, stoppedReason: 'failed', failureCode: 'dsh-unavailable', ...(outcome.detail === undefined ? {} : { failureDetail: outcome.detail }) }
  return { stopped: true, stoppedReason: 'failed', failureCode: outcome.code, ...(outcome.detail === undefined ? {} : { failureDetail: outcome.detail }) }
}

const toolInvocationsOf = (calls: readonly Readonly<{ name: string; callId: string | null }>[]): readonly AgentRuntimeToolInvocation[] =>
  calls.map((call) => ({ toolCallId: call.callId ?? call.name, toolName: call.name }))

export function createDshBriefRunner(deps: DshBriefRunnerDeps): DailyBriefAgentRunner {
  let turn = 0
  /** 这一期的身份（start 定、continue 沿用）：key 与 trace 都要它，continue 的入参里没有。 */
  let edition: Readonly<{ editionDate: string; periodId: string; locale: 'zh-CN' | 'en-US' }> | undefined
  const keyFor = (input: Readonly<{ editionDate: string; periodId: string; locale: string }>, index: number): string =>
    `briefing:${input.editionDate}:${input.periodId}:${input.locale}:${index}`

  const runtimeOf = async (): Promise<Readonly<{ port: DshInvocationPort; botId: string }> | undefined> => {
    if (deps.resolveRuntime !== undefined) return Promise.resolve(deps.resolveRuntime()).catch(() => undefined)
    return deps.port !== undefined && deps.botId !== undefined ? { port: deps.port, botId: deps.botId } : undefined
  }

  const runOnce = async (input: Readonly<{
    editionDate: string
    periodId: string
    locale: 'zh-CN' | 'en-US'
    text: string
  }>): Promise<Readonly<{
    sessionId: string
    assistantText: string
    toolInvocations: readonly AgentRuntimeToolInvocation[]
    dshTrace?: Readonly<{ botId: string; runId: string; turn: number; mode: 'terminal' | 'queued'; replayed: boolean }>
  } & ReturnType<typeof stoppedOf>>> => {
    const runtime = await runtimeOf()
    if (runtime === undefined) {
      // DSH 起不来/端口没接：具名失败，绝不悄悄走旧链路。
      return { sessionId: 'dsh-unavailable', assistantText: '', toolInvocations: [], stopped: true as const, stoppedReason: 'failed' as const, failureCode: 'dsh-unavailable' }
    }
    turn += 1
    const result = await runtime.port.invoke({
      botId: runtime.botId,
      idempotencyKey: keyFor(input, turn),
      text: input.text,
      timeoutMs: deps.timeoutMs
    })
    const dshTrace = {
      botId: runtime.botId, runId: result.runId, turn, mode: result.mode, replayed: result.replayed
    } as const
    deps.onTrace?.({ ...dshTrace, editionDate: input.editionDate, periodId: input.periodId, locale: input.locale })
    const outcome = result.outcome
    return {
      sessionId: runtime.botId,
      assistantText: outcome.state === 'completed' ? outcome.text : '',
      toolInvocations: toolInvocationsOf(result.toolCalls ?? []),
      dshTrace,
      ...stoppedOf(outcome)
    }
  }

  return Object.freeze({
    async start(input) {
      edition = { editionDate: input.date, periodId: input.periodId, locale: input.locale }
      const outcome = await runOnce({
        editionDate: input.date, periodId: input.periodId, locale: input.locale, text: input.prompt
      })
      return { created: false, ...outcome }
    },
    async continue(_sessionId, text) {
      // 续问还是同一个 bot/session；期号与语言沿用 start 记下的这一期（不能用 sessionId 顶）。
      const current = edition ?? { editionDate: 'unknown', periodId: 'unknown', locale: 'zh-CN' as const }
      return runOnce({ editionDate: current.editionDate, periodId: current.periodId, locale: current.locale, text })
    },
    async finish() {
      // 生成结束后写 trace 由调用方做（它才有 attempts 库）；这里没有额外的收尾动作。
    }
  })
}
