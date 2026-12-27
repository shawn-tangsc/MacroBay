/**
 * §9.18 生成帖子 8 棒（§9.47.3）→ 首页 zsh 流水：按「新出现的 step」各写一行（真实执行者）。
 *
 * 去重键 = `index|at|actor`：同一步因 record 多次回调只写一次；redo 重交有新 at → 算新动作再写。
 * 状态挂在 workflow 对象上（同一单的所有 snapshot 共用同一个 workflow），不往主文件加状态。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import {
  SNAKE_STREAM_ACTOR, appendWeMediaStepLine, appendWeMediaStreamLine, shortTitleOf
} from '../candidates/streamLines'

const seenByWorkflow = new WeakMap<object, Set<string>>()

export function streamNewStepsOf(run: GroupTaskRun): void {
  let seen = seenByWorkflow.get(run.workflow)
  if (seen === undefined) {
    seen = new Set<string>()
    seenByWorkflow.set(run.workflow, seen)
  }
  for (const step of run.steps) {
    const key = `${String(step.index)}|${step.at}|${step.actor}`
    if (seen.has(key)) continue
    seen.add(key)
    appendWeMediaStepLine({ actorName: step.actor, stepName: step.name, data: step.data })
  }
}

/** 终态一行（成功/失败/驳回）；postgen 通用工作记录行已关，由 8 棒 + 本行 + 发布行表达。 */
export function appendPostOutcomeStreamLineOf(input: Readonly<{
  title: string
  status: 'succeeded' | 'failed' | 'refused'
  ready?: boolean
}>): void {
  appendWeMediaStreamLine({
    actorKey: SNAKE_STREAM_ACTOR,
    actionKey: 'outcome',
    resultKey: input.status === 'succeeded'
      ? (input.ready === true ? 'draftReady' : 'outcomeSucceeded')
      : input.status === 'failed' ? 'outcomeFailed' : 'outcomeRefused',
    resultParams: { title: shortTitleOf(input.title) },
    ...(input.status === 'failed' ? { failure: true } : {})
  })
}
