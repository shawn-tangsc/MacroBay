/**
 * 「测试群能力」结果的**平台侧出口**（2026-12-12）。
 *
 * 平台不碰产品数据：这里只留一个注册位，产品在启动时把「写记录 / 推手机」的实现注册进来，
 * 自测跑完把结果交出去。没注册就什么都不做——调用方据此不声称「已写记录」。
 */
export type GroupSelfTestStepOutcome = Readonly<{ actorKey: string; summary: string }>

export type GroupSelfTestOutcomeValue = Readonly<{
  roomName: string
  ok: boolean
  step: string
  detail: string
  seconds: number
  steps: readonly GroupSelfTestStepOutcome[]
}>

export type GroupSelfTestOutcomeSink = (outcome: GroupSelfTestOutcomeValue) => Promise<void> | void

let sink: GroupSelfTestOutcomeSink | undefined

/** 产品启动时调一次；重复注册以后一次为准（幂等）。 */
export function setGroupSelfTestOutcomeSink(next: GroupSelfTestOutcomeSink | undefined): void {
  sink = next
}

/** 交结果给产品侧；没注册回 false（不假装写过）。 */
export async function deliverGroupSelfTestOutcome(outcome: GroupSelfTestOutcomeValue): Promise<boolean> {
  if (sink === undefined) return false
  await sink(outcome)
  return true
}

/** 用例用：清空注册。 */
export function forgetGroupSelfTestOutcomeSinkForTest(): void {
  sink = undefined
}
