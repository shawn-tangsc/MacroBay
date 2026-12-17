/**
 * agent 任务的统一转发（设计 §9.7.2）：**调用方不写留痕，转发层自动写**。
 *
 * 一次 `runAgentTask` 在殿上留下：
 *  - 调用前 `start`（运行中）；
 *  - 每个 `onStep` 一行 `update`（可选中途步骤）；
 *  - 正常返回 `finish`（带用量与正文指针）；抛错/超时 `fail`；取消 `stop`；
 *  - 内部子派发：先写 `handoff`（交给谁），再接一条接手方 `start`（带 `acceptedFrom` + `parentRevision`）。
 *
 * 入参**没有** `revision` / `recordedAt` / 状态名：状态由结果映射，版本由库定。
 */
import { agentTurn, type AgentStep, type AgentSubDispatch } from './agentTurn'
import {
  appendNextVersion,
  recordWork,
  type WorkRecordInputWithoutMechanics,
  type WorkRecordResult
} from '../runtime/records'

export type AgentTaskInput = Readonly<{
  actorId: string
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  goal: string
  moduleId?: string | null
  triggerRuleId?: string
  detailRef?: Readonly<Record<string, unknown>>
  onStep?: (step: AgentStep) => void
  timeoutMs?: number
  signal?: AbortSignal
}>

export type AgentTaskResult =
  | Readonly<{ state: 'succeeded'; text: string; usage?: number | null; detailRef?: Readonly<Record<string, unknown>> }>
  | Readonly<{ state: 'failed' | 'timeout' | 'aborted'; reason: string }>

type Recorder = Readonly<{
  write: (input: WorkRecordInputWithoutMechanics) => WorkRecordResult
  versioned: (input: WorkRecordInputWithoutMechanics) => WorkRecordResult
  now: () => string
}>

/** 测试可替换的记录器（默认走平台机械层；用例里注入假实现来数「写了几行、写了什么」）。 */
let recorder: Recorder | null = null

export function configureAgentTaskRecorderForTests(next: Recorder | null): void {
  recorder = next
}

function currentRecorder(): Recorder {
  if (recorder !== null) return recorder
  return {
    write: recordWork,
    versioned: appendNextVersion,
    now: () => new Date().toISOString()
  }
}

/** 取消/超时都靠这个判断：`AbortSignal.reason` 若是超时标记，就记 `fail`（timeout）而不是 `stop`。 */
const TIMEOUT_REASON = Symbol.for('agent-hall.timeout')

function failed(input: AgentTaskInput, reason: string): AgentTaskResult {
  const rec = currentRecorder()
  rec.write({
    ...baseOf(input),
    event: 'fail',
    occurredAt: rec.now(),
    titleKey: input.titleKey,
    payload: { reason }
  })
  return Object.freeze({ state: 'failed', reason })
}

function baseOf(input: AgentTaskInput) {
  return {
    workKey: input.workKey,
    actorId: input.actorId,
    occurredAt: '',
    titleKey: input.titleKey,
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId }),
    ...(input.triggerRuleId === undefined ? {} : { triggerRuleId: input.triggerRuleId })
  }
}

export function runAgentTask(input: AgentTaskInput): Promise<AgentTaskResult> {
  return runTask(input)
}

async function runTask(input: AgentTaskInput): Promise<AgentTaskResult> {
  const rec = currentRecorder()
  // 1) 调用前：开始（版本由库定）。
  rec.write({ ...baseOf(input), event: 'start', occurredAt: rec.now() })

  const controller = new AbortController()
  let timedOut = false
  const timer =
    input.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true
          controller.abort(TIMEOUT_REASON)
        }, input.timeoutMs)
  const onAbort = (): void => controller.abort(input.signal?.reason)
  input.signal?.addEventListener('abort', onAbort, { once: true })

  // 2) 子派发：handoff（发起方）+ start（接手方，带 acceptedFrom/parentRevision）。
  let parentRevision: number | undefined
  const onDispatch = (dispatch: AgentSubDispatch): void => {
    const handoff = rec.write({
      ...baseOf(input),
      event: 'handoff',
      occurredAt: rec.now(),
      titleKey: dispatch.labelKey,
      handoff: { to: dispatch.to }
    })
    const revision = handoff.state === 'written' ? handoff.revision : undefined
    if (revision !== undefined) parentRevision = revision
    rec.write({
      workKey: input.workKey,
      actorId: dispatch.to,
      event: 'start',
      occurredAt: rec.now(),
      titleKey: dispatch.labelKey,
      ...(revision === undefined ? {} : { acceptedFrom: input.actorId, parentRevision: revision })
    })
  }

  /** 端口不保证响应 abort：超时/取消由转发层自己兜住（Promise.race），不能把调用方挂死。 */
  const aborted = new Promise<never>((_resolve, reject) => {
    if (controller.signal.aborted) {
      reject(new Error('aborted'))
      return
    }
    controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
  try {
    const result = await Promise.race([agentTurn().run({
      actorId: input.actorId,
      workKey: input.workKey,
      goal: input.goal,
      signal: controller.signal,
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      onStep: (step) => {
        rec.versioned({ ...baseOf(input), event: 'update', occurredAt: rec.now(), titleKey: step.labelKey, ...(step.payload === undefined ? {} : { payload: step.payload }) })
        input.onStep?.(step)
      },
      onDispatch
    }), aborted])
    // 3) 成功：finish 带用量与正文指针。
    rec.write({
      ...baseOf(input),
      event: 'finish',
      occurredAt: rec.now(),
      titleKey: input.titleKey,
      payload: {
        ...(result.detailRef === undefined ? {} : { detailRef: result.detailRef }),
        ...(result.usage === undefined || result.usage === null ? {} : { usage: result.usage })
      },
      ...(result.detailRef === undefined ? {} : { detailRef: result.detailRef })
    })
    return Object.freeze({
      state: 'succeeded',
      text: result.text,
      ...(result.usage === undefined ? {} : { usage: result.usage }),
      ...(result.detailRef === undefined ? {} : { detailRef: result.detailRef })
    })
  } catch (error) {
    if (timedOut) {
      rec.write({ ...baseOf(input), event: 'fail', occurredAt: rec.now(), titleKey: input.titleKey, payload: { reason: 'timeout' } })
      return Object.freeze({ state: 'timeout', reason: 'timeout' })
    }
    if (controller.signal.aborted) {
      rec.write({ ...baseOf(input), event: 'stop', occurredAt: rec.now(), titleKey: input.titleKey, payload: { reason: 'aborted' } })
      return Object.freeze({ state: 'aborted', reason: 'aborted' })
    }
    return failed(input, error instanceof Error ? error.message : String(error))
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    input.signal?.removeEventListener('abort', onAbort)
    void parentRevision
  }
}
