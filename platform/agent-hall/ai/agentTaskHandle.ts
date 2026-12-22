/**
 * 分段句柄 `beginAgentTask`（设计 §9.7.8）：**长事务任务的唯一合法形状**，不是 `runAgentTask` 的替代。
 *
 * 为什么需要它：分析运行这类任务，`start` 必须与 `queued→running` 同一个事务、终态必须与结论落库
 * 同一个事务；而 AI 是异步的，SQLite 不能跨 `await` 持仓事务。所以把「写一行」拆成同步句柄，
 * 由调用方放进自己的事务里调用。
 *
 * 四条硬约束（可判红）：
 *  1. 句柄方法**同步写、不开事务**（事务由调用方给）；
 *  2. 事件由方法名决定，调用方不传 `event` / `status`；`abandoned` / `superseded` / `expired` /
 *     `cancelled` 这些旧说法一律映射 `stop`；
 *  3. 同一个 `workKey` **只开一次 `start`、只写一次终态**；重复调用无害（不第二行、不覆盖）；
 *  4. 一次 `await` 能包住的任务不许用它——那是 `runAgentTask` 的事（调用点白名单只有分析编排一处）。
 */
import { agentTurn, type AgentStep, type AgentSubDispatch, type AgentTurnPort, type AgentTurnResult } from './agentTurn'
import {
  addAgentTurnUsage,
  agentTurnUsagePayloadOf,
  initialAgentTurnUsage,
  type AgentTurnUsage
} from './agentTurnUsage'
import { currentAgentTaskRecorder } from './agentTaskRecorder'
import type { AgentTaskInput, AgentTaskResult } from './runAgentTask'

/** 一次收口/更新可带的内容覆盖（内容归调用方：标题参数、指针、payload、发生时刻）。 */
export type AgentTaskSettlement = Readonly<{
  occurredAt?: string
  titleKey?: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  detailRef?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
  /**
   * 只和 `stop` 搭配：条件不成立所以没干活（`skipped`）——殿上显示「已跳过」而不是「已中止」。
   * 不给就是原来的 `stopped`；`finish`/`fail` 不看这个字段。
   */
  terminal?: 'skipped'
}>

export type AgentTaskRunInput = Readonly<{
  /** 缺省沿用 beginAgentTask 入参里的 goal。 */
  goal?: string
  timeoutMs?: number
  signal?: AbortSignal
  onStep?: (step: AgentStep) => void
  onDispatch?: (dispatch: AgentSubDispatch) => void
}>

export type AgentTaskHandle = Readonly<{
  /** 写进去的 start 版本（交接的 `parentRevision` 用它；没写成为 undefined）。 */
  startRevision: number | undefined
  /** 中途步骤：一行 `update`（版本自增）。 */
  update: (step: AgentStep & AgentTaskSettlement) => void
  /** 子派发：`handoff`（交给谁）+ 接手方 `start`（acceptedFrom/parentRevision）。 */
  handoff: (dispatch: AgentSubDispatch) => void
  /**
   * 推荐：由入口代调一次 AI 轮次端口，拿到结果并把回报的用量累加（§9.11）。
   * 句柄已经持有 actorId/workKey，调用方只给这一轮的可选覆盖。
   */
  run: (port: AgentTurnPort, input?: AgentTaskRunInput) => Promise<AgentTurnResult>
  /** 兜底：框架调用点分散时直接报一次用量。**报用量不算留痕动作**。 */
  addUsage: (usage: AgentTurnUsage) => void
  /** 终态：成功。重复调用无害。 */
  finish: (result: Readonly<{ text?: string; detailRef?: Readonly<Record<string, unknown>> }> & AgentTaskSettlement) => void
  /** 终态：失败。`reason` 进 payload（只放码/一句事实，不放正文）。 */
  fail: (reason: string, extra?: AgentTaskSettlement) => void
  /**
   * 终态：停止。`reason` 收旧说法（abandoned / superseded / expired / cancelled）与其人话版，
   * 状态一律 `stopped`——「没跑完就停了」不是失败。
   */
  stop: (reason: string, extra?: AgentTaskSettlement) => void
}>

function baseOf(input: AgentTaskInput) {
  return {
    workKey: input.workKey,
    actorId: input.actorId,
    titleKey: input.titleKey,
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId }),
    ...(input.triggerRuleId === undefined ? {} : { triggerRuleId: input.triggerRuleId })
  }
}

/** 合并一次调用的覆盖项到基础字段（未给的沿用 input）。 */
function overOf(input: AgentTaskInput, extra: AgentTaskSettlement | undefined) {
  const titleKey = extra?.titleKey ?? input.titleKey
  const titleParams = extra?.titleParams ?? input.titleParams
  const detailRef = extra?.detailRef ?? input.detailRef
  return {
    ...baseOf(input),
    titleKey,
    ...(titleParams === undefined ? {} : { titleParams }),
    ...(detailRef === undefined ? {} : { detailRef })
  }
}

export function beginAgentTask(input: AgentTaskInput): AgentTaskHandle {
  const rec = currentAgentTaskRecorder()
  const start = rec.write({
    ...baseOf(input),
    event: 'start',
    occurredAt: input.occurredAt ?? rec.now(),
    ...(input.payload === undefined ? {} : { payload: input.payload })
  })
  const startRevision = start.state === 'written' ? start.revision : undefined
  let settled = false
  let usage = initialAgentTurnUsage()
  const addUsage = (next: AgentTurnUsage): void => {
    if (settled) return
    usage = addAgentTurnUsage(usage, next)
  }

  const settle = (event: 'finish' | 'fail' | 'stop', payload?: Readonly<Record<string, unknown>>, detailRef?: Readonly<Record<string, unknown>>, extra?: AgentTaskSettlement, terminal?: 'skipped') => {
    if (settled) return
    settled = true
    // 用量字段由入口独占：调用方 payload 里的旧 tokens 一律丢掉，换成入口累计值。
    const base: Record<string, unknown> = { ...(payload ?? {}) }
    delete base.tokens
    delete base.tokensUnavailable
    delete base.outputChars
    rec.write({
      ...overOf(input, extra),
      event,
      occurredAt: extra?.occurredAt ?? rec.now(),
      payload: { ...base, ...agentTurnUsagePayloadOf(usage) },
      ...(detailRef === undefined ? {} : { detailRef }),
      ...(terminal === undefined ? {} : { terminal })
    })
  }

  const update = (step: AgentStep): void => {
    if (settled) return
    rec.versioned({
      ...baseOf(input),
      event: 'update',
      occurredAt: rec.now(),
      titleKey: step.labelKey,
      ...(step.payload === undefined ? {} : { payload: step.payload })
    })
  }
  const handoff = (dispatch: AgentSubDispatch): void => {
    if (settled) return
    const written = rec.write({
      ...baseOf(input),
      event: 'handoff',
      occurredAt: rec.now(),
      titleKey: dispatch.labelKey,
      handoff: { to: dispatch.to }
    })
    const revision = written.state === 'written' ? written.revision : undefined
    rec.write({
      workKey: input.workKey,
      actorId: dispatch.to,
      event: 'start',
      occurredAt: rec.now(),
      titleKey: dispatch.labelKey,
      ...(revision === undefined ? {} : { acceptedFrom: input.actorId, parentRevision: revision })
    })
  }
  const run = async (port: AgentTurnPort, runInput: AgentTaskRunInput = {}): Promise<AgentTurnResult> => {
    const result = await port.run({
      actorId: input.actorId,
      workKey: input.workKey,
      goal: runInput.goal ?? input.goal,
      onStep: (step) => {
        update(step)
        runInput.onStep?.(step)
      },
      onDispatch: (dispatch) => {
        handoff(dispatch)
        runInput.onDispatch?.(dispatch)
      },
      ...(runInput.timeoutMs === undefined && input.timeoutMs === undefined
        ? {}
        : { timeoutMs: runInput.timeoutMs ?? input.timeoutMs }),
      ...(runInput.signal === undefined && input.signal === undefined
        ? {}
        : { signal: runInput.signal ?? input.signal })
    })
    // 端口成功返回就算调过一次：没回报用量也记 calls=1（tokens 缺席 + tokensUnavailable）。
    addUsage(result.usage ?? { calls: 1 })
    return result
  }

  return Object.freeze({
    startRevision,
    update,
    handoff,
    run,
    addUsage,
    finish: (result): void => {
      settle('finish', result.payload, result.detailRef, result)
    },
    fail: (reason: string, extra?: AgentTaskSettlement): void => settle('fail', extra?.payload ?? { reason }, extra?.detailRef, extra),
    stop: (reason: string, extra?: AgentTaskSettlement): void =>
      settle('stop', extra?.payload ?? { reason }, extra?.detailRef, extra, extra?.terminal)
  })
}

/**
 * 一次 `await` 能包住的任务用这个（内部就是 begin + 调端口 + 收口）：
 * 只有「必须和调用方事务同生共死」的长任务才直接用句柄。
 */
export async function runAgentTaskWithPort(input: AgentTaskInput): Promise<AgentTaskResult> {
  const handle = beginAgentTask(input)
  try {
    const result = await handle.run(agentTurn(), {
      ...(input.onStep === undefined ? {} : { onStep: input.onStep })
    })
    handle.finish({
      text: result.text,
      ...(result.detailRef === undefined ? {} : { detailRef: result.detailRef })
    })
    return Object.freeze({
      state: 'succeeded',
      text: result.text,
      ...(result.usage === undefined || result.usage === null ? {} : { usage: result.usage }),
      ...(result.detailRef === undefined ? {} : { detailRef: result.detailRef })
    })
  } catch (error) {
    if (input.signal?.aborted === true) {
      handle.stop('aborted')
      return Object.freeze({ state: 'aborted', reason: 'aborted' })
    }
    const reason = error instanceof Error ? error.message : String(error)
    handle.fail(reason)
    return Object.freeze({ state: 'failed', reason })
  }
}
