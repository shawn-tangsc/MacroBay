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
import { agentTurn, type AgentStep, type AgentSubDispatch } from './agentTurn'
import { currentAgentTaskRecorder } from './agentTaskRecorder'
import type { AgentTaskInput, AgentTaskResult } from './runAgentTask'

/** 一次收口/更新可带的内容覆盖（内容归调用方：标题参数、指针、payload、发生时刻）。 */
export type AgentTaskSettlement = Readonly<{
  occurredAt?: string
  titleKey?: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  detailRef?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
}>

export type AgentTaskHandle = Readonly<{
  /** 写进去的 start 版本（交接的 `parentRevision` 用它；没写成为 undefined）。 */
  startRevision: number | undefined
  /** 中途步骤：一行 `update`（版本自增）。 */
  update: (step: AgentStep & AgentTaskSettlement) => void
  /** 子派发：`handoff`（交给谁）+ 接手方 `start`（acceptedFrom/parentRevision）。 */
  handoff: (dispatch: AgentSubDispatch) => void
  /** 终态：成功。重复调用无害。 */
  finish: (result: Readonly<{ text?: string; usage?: number | null; detailRef?: Readonly<Record<string, unknown>> }> & AgentTaskSettlement) => void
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

  const settle = (event: 'finish' | 'fail' | 'stop', payload?: Readonly<Record<string, unknown>>, detailRef?: Readonly<Record<string, unknown>>, extra?: AgentTaskSettlement) => {
    if (settled) return
    settled = true
    rec.write({
      ...overOf(input, extra),
      event,
      occurredAt: extra?.occurredAt ?? rec.now(),
      ...(payload === undefined ? {} : { payload }),
      ...(detailRef === undefined ? {} : { detailRef })
    })
  }

  return Object.freeze({
    startRevision,
    update: (step: AgentStep): void => {
      if (settled) return
      rec.versioned({
        ...baseOf(input),
        event: 'update',
        occurredAt: rec.now(),
        titleKey: step.labelKey,
        ...(step.payload === undefined ? {} : { payload: step.payload })
      })
    },
    handoff: (dispatch: AgentSubDispatch): void => {
      if (settled) return
      const handoff = rec.write({
        ...baseOf(input),
        event: 'handoff',
        occurredAt: rec.now(),
        titleKey: dispatch.labelKey,
        handoff: { to: dispatch.to }
      })
      const revision = handoff.state === 'written' ? handoff.revision : undefined
      rec.write({
        workKey: input.workKey,
        actorId: dispatch.to,
        event: 'start',
        occurredAt: rec.now(),
        titleKey: dispatch.labelKey,
        ...(revision === undefined ? {} : { acceptedFrom: input.actorId, parentRevision: revision })
      })
    },
    finish: (result): void => {
      settle(
        'finish',
        result.payload ?? {
          ...(result.usage === undefined || result.usage === null ? {} : { usage: result.usage })
        },
        result.detailRef,
        result
      )
    },
    fail: (reason: string, extra?: AgentTaskSettlement): void => settle('fail', extra?.payload ?? { reason }, extra?.detailRef, extra),
    stop: (reason: string, extra?: AgentTaskSettlement): void => settle('stop', extra?.payload ?? { reason }, extra?.detailRef, extra)
  })
}

/**
 * 一次 `await` 能包住的任务用这个（内部就是 begin + 调端口 + 收口）：
 * 只有「必须和调用方事务同生共死」的长任务才直接用句柄。
 */
export async function runAgentTaskWithPort(input: AgentTaskInput): Promise<AgentTaskResult> {
  const handle = beginAgentTask(input)
  try {
    const result = await agentTurn().run({
      actorId: input.actorId,
      workKey: input.workKey,
      goal: input.goal,
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      onStep: (step) => {
        handle.update(step)
        input.onStep?.(step)
      },
      onDispatch: (dispatch) => handle.handoff(dispatch)
    })
    handle.finish({
      text: result.text,
      ...(result.usage === undefined ? {} : { usage: result.usage }),
      ...(result.detailRef === undefined ? {} : { detailRef: result.detailRef })
    })
    return Object.freeze({
      state: 'succeeded',
      text: result.text,
      ...(result.usage === undefined ? {} : { usage: result.usage }),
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
