import { stepNameOf, type GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

export type PostGenerationCurrentStep = Readonly<{ index: number; name: string }>

/**
 * 当前棒写进记录 payload 的形状：只在 running 且平台给了 cursor 时写；
 * 终态、待结算或没有 cursor 时写 null（payload 最新版合并会把旧值盖掉，不留旧当前棒）。
 */
export function currentStepPayloadOf(
  run: Pick<GroupTaskRun, 'cursor' | 'workflow'>,
  status: 'running' | 'succeeded' | 'failed' | 'refused'
): PostGenerationCurrentStep | null {
  if (status !== 'running' || run.cursor === undefined) return null
  const spec = run.workflow.steps?.[run.cursor]
  if (spec === undefined) return null
  const name = stepNameOf(spec)
  return name === '' ? null : Object.freeze({ index: run.cursor, name })
}
