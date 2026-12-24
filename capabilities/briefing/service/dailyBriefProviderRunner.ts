import type { AgentRuntimeToolInvocation } from '@platform/ai/agent/contracts/toolInvocation'
import type { InvocationOutcome } from '@platform/ai/agent/capabilities/invocation'
import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'

import type { DailyBriefAgentRunner } from './dailyBriefAgentRunner'

/**
 * 日报生成走 DSH 卯兔会话（用户 2026-12-05：换调用点，不加开关，回退靠 revert 那一笔）。
 *
 * **为什么不实现旧的日报编辑会话端口**：那个口的 `send` 返回 `AgentChatRuntimeResult`，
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
export type DailyBriefProviderTrace = Readonly<{
  botId: string
  /** 这一轮实际写入的 DSH 段：换段成功时是新段 id，拿不到时是 botId（旧 part，原行为）。 */
  sessionId: string
  runId: string
  mode: 'terminal' | 'queued'
  replayed: boolean
  /** 这一跳是第几轮（start 为 1，纠正轮递增）；用来对应「会话里第几次发言」。 */
  turn: number
  editionDate: string
  periodId: string
  locale: 'zh-CN' | 'en-US'
}>

export type DailyBriefProviderRunnerDeps = Readonly<{
  /** 固定端口（测试/已接线时）。真正装配用下面的 `resolveRuntime`。 */
  port?: InvocationPort
  /** 卯兔的**真实 bot/session id**（角色键不是 id；解析不到就别发请求）。 */
  botId?: string
  /**
   * 每次用之前拿 `{port, botId}`：装配点从这里取 DSH 端口（内部应按需拉起 DSH）。
   * 拿不到就是 `dsh-unavailable`——**不静默退回旧链路**（旧代码保留，回退靠 revert）。
   */
  resolveRuntime?: () => Promise<Readonly<{ port: InvocationPort; botId: string }> | undefined>
  /** 业务给的总超时（日报 300–600s），端口不设默认。 */
  timeoutMs: number
  /** 落 trace：`daily_briefing_attempts.trace_json` 由调用方写（这里只交数据）。 */
  onTrace?: (trace: DailyBriefProviderTrace) => void
  /**
   * 换段日志出口（`MI_DSH_FRESH_PART`）：成功、忙、失败各一行，不静默。
   * 缺省写 stdout；装配时接平台的落盘日志。
   */
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  /**
   * 任务开始前换干净 part：**默认开**（用户 2026-12-24：每次任务开始前先开一段干净 part，无特例）。
   * 装配按环境变量 `MACROBAY_FRESH_PART_AFTER_BRIEFING` 作为回滚开关传入；显式 0/false/no/off 才关。
   */
  freshPartBeforeTask?: boolean
}>

/** 端口四态 → runner 的三态（失败原因一律具名，不吞）。 */
function stoppedOf(outcome: InvocationOutcome): Readonly<{ stopped?: true; stoppedReason?: 'failed'; failureCode?: string; failureDetail?: string }> {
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

/** 换段是这一单开始前的附加动作：2 秒上界，绝不让第一问替它等（与平台分析侧同口径）。 */
const FRESH_PART_TIMEOUT_MS = 2_000

/**
 * 日报线的换段回滚开关：未设置＝开；显式 0/false/no/off 才关。
 * 平台全入口回滚开关 `MACROBAY_FRESH_PART_BEFORE_TASK` 同样生效（用户 2026-12-24/25）。
 */
export const FRESH_PART_BRIEFING_ENV = 'MACROBAY_FRESH_PART_AFTER_BRIEFING'
export function briefingFreshPartEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  for (const key of [FRESH_PART_BRIEFING_ENV, 'MACROBAY_FRESH_PART_BEFORE_TASK']) {
    const raw = env[key]
    if (raw !== undefined && ['0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase())) return false
  }
  return true
}

export function createDailyBriefProviderRunner(deps: DailyBriefProviderRunnerDeps): DailyBriefAgentRunner {
  /**
   * 每个任务自己的一份状态（2026-12-24 并发修正）：按 start 返回的 sessionId（拿到新段时就是新段 id，
   * 拿不到时是 botId）为键；两期/两语言/手动＋定时并发生成时互不覆盖。
   */
  type BriefTask = {
    readonly edition: Readonly<{ editionDate: string; periodId: string; locale: 'zh-CN' | 'en-US' }>
    /** 这一次任务的新 part sessionId；换段拿不到时不设，invoke 不传 sessionId（按旧 part 继续）。 */
    readonly freshSessionId?: string
    turn: number
    readonly botId: string
  }
  const tasks = new Map<string, BriefTask>()
  const keyFor = (input: Readonly<{ editionDate: string; periodId: string; locale: string }>, index: number): string =>
    `briefing:${input.editionDate}:${input.periodId}:${input.locale}:${index}`
  const runIdFor = (input: Readonly<{ editionDate: string; periodId: string; locale: string }>): string =>
    `briefing:${input.editionDate}:${input.periodId}:${input.locale}`

  const runtimeOf = async (): Promise<Readonly<{ port: InvocationPort; botId: string }> | undefined> => {
    if (deps.resolveRuntime !== undefined) return Promise.resolve(deps.resolveRuntime()).catch(() => undefined)
    return deps.port !== undefined && deps.botId !== undefined ? { port: deps.port, botId: deps.botId } : undefined
  }

  const emitFreshPart = (level: 'info' | 'warn', fields: Readonly<Record<string, unknown>>): void => {
    if (deps.log !== undefined) deps.log(level, 'MI_DSH_FRESH_PART', fields)
    else console.log(JSON.stringify({ marker: 'MI_DSH_FRESH_PART', ...fields }))
  }

  /**
   * 任务开始前先开一段干净 part（用户 2026-12-24：每次任务开始前先清上下文，无特例）。
   * 只在 start（一期 × 语言的一次生成）调用；同一任务里的选材纠正、写作、修补续问共用这一段。
   * 忙/不支持/失败/抛错都只记一行，按旧 part 继续，不重试、不阻塞这一单。
   */
  const openFreshPart = async (
    runtime: Readonly<{ port: InvocationPort; botId: string }>,
    runId: string
  ): Promise<string | undefined> => {
    const start = runtime.port.startFreshPart
    if (typeof start !== 'function') return undefined
    try {
      const outcome = await start.call(runtime.port, {
        botId: runtime.botId,
        signal: AbortSignal.timeout(FRESH_PART_TIMEOUT_MS)
      })
      if (outcome.state === 'started') {
        emitFreshPart('info', { runId, botId: runtime.botId, state: 'started', sessionId: outcome.sessionId })
        return outcome.sessionId
      }
      emitFreshPart('info', {
        runId, botId: runtime.botId, state: 'not-started', code: outcome.code,
        ...(outcome.detail === undefined ? {} : { detail: outcome.detail })
      })
      return undefined
    } catch (error) {
      emitFreshPart('warn', {
        runId, botId: runtime.botId, state: 'not-started', code: 'fresh-part-threw',
        detail: error instanceof Error ? error.message : String(error)
      })
      return undefined
    }
  }

  const runOnce = async (
    runtime: Readonly<{ port: InvocationPort; botId: string }>,
    task: BriefTask,
    input: Readonly<{ text: string }>,
    key: string
  ): Promise<Readonly<{
    sessionId: string
    assistantText: string
    toolInvocations: readonly AgentRuntimeToolInvocation[]
    dshTrace?: Readonly<{ botId: string; sessionId: string; runId: string; turn: number; mode: 'terminal' | 'queued'; replayed: boolean }>
  } & ReturnType<typeof stoppedOf>>> => {
    task.turn += 1
    const result = await runtime.port.invoke({
      botId: runtime.botId,
      ...(task.freshSessionId === undefined ? {} : { sessionId: task.freshSessionId }),
      idempotencyKey: keyFor(task.edition, task.turn),
      text: input.text,
      timeoutMs: deps.timeoutMs
    })
    const dshTrace = {
      botId: runtime.botId, sessionId: key, runId: result.runId, turn: task.turn, mode: result.mode, replayed: result.replayed
    } as const
    deps.onTrace?.({
      ...dshTrace,
      editionDate: task.edition.editionDate, periodId: task.edition.periodId, locale: task.edition.locale
    })
    const outcome = result.outcome
    return {
      sessionId: key,
      assistantText: outcome.state === 'completed' ? outcome.text : '',
      toolInvocations: toolInvocationsOf(result.toolCalls ?? []),
      dshTrace,
      ...stoppedOf(outcome)
    }
  }

  const unavailable = { assistantText: '', toolInvocations: [], stopped: true as const, stoppedReason: 'failed' as const, failureCode: 'dsh-unavailable' }

  return Object.freeze({
    async start(input) {
      const runtime = await runtimeOf()
      if (runtime === undefined) {
        // DSH 起不来/端口没接：具名失败，绝不悄悄走旧链路。
        return { created: false, sessionId: 'dsh-unavailable', ...unavailable }
      }
      const edition = { editionDate: input.date, periodId: input.periodId, locale: input.locale } as const
      const freshSessionId = deps.freshPartBeforeTask === false
        ? undefined
        : await openFreshPart(runtime, runIdFor(edition))
      // 新段拿到时 key 就是新段 id（attempts/provenance 与 dshTrace 都指得到它）；拿不到时保持原行为用 botId。
      const key = freshSessionId ?? runtime.botId
      const task: BriefTask = {
        edition,
        ...(freshSessionId === undefined ? {} : { freshSessionId }),
        turn: 0,
        botId: runtime.botId
      }
      tasks.set(key, task)
      input.onSession?.(key)
      const outcome = await runOnce(runtime, task, { text: input.prompt }, key)
      return { created: false, ...outcome }
    },
    async continue(sessionId, text) {
      // 用 start 返回的 key 取回本任务的身份与该段 id：并发交错时各落各的段，中途不换段。
      const runtime = await runtimeOf()
      let task = tasks.get(sessionId)
      if (task === undefined) {
        task = {
          edition: { editionDate: 'unknown', periodId: 'unknown', locale: 'zh-CN' },
          turn: 0,
          botId: runtime?.botId ?? sessionId
        }
        tasks.set(sessionId, task)
      }
      if (runtime === undefined) return unavailable
      return runOnce(runtime, task, { text }, sessionId)
    },
    async finish(sessionId) {
      // 生成结束后写 trace 由调用方做（它才有 attempts 库）；这里只释放这个任务的会话状态。
      tasks.delete(sessionId)
    }
  })
}
