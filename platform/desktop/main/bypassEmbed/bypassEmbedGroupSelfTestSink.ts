/**
 * 「测试群能力」结果的**平台侧出口**（2026-12-12）。
 *
 * 平台不碰产品数据：这里只留一个注册位，产品在启动时把「写记录 / 推手机」的实现注册进来，
 * 自测跑完把结果交出去。没注册就什么都不做——调用方据此不声称「已写记录」。
 */
/**
 * 每个角色交的那一份：`summary` 是它自己说的原文（不替它编），
 * `at` / `ms` 是**这一次交付的时刻与用时**（详情抽屉要画「时刻 · 交了什么 · 用时」，
 * 早先这里是同一个时刻、用时写 0，等于三列有两列是假的——用户 2026-12-13 要求每个角色都上报数据）。
 */
export type GroupSelfTestStepOutcome = Readonly<{
  actorKey: string
  summary: string
  /** 从平台开口起算、这条发言被看到的毫秒时刻。 */
  at?: number
  /** 这条交付花了多久（毫秒）：第一条从开口算，第二条从第一条被看到算。 */
  ms?: number
}>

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
let startSink: ((roomName: string) => Promise<void> | void) | undefined

/**
 * 「开始跑」那一刻（2026-12-13 用户：点完要先在列表里看到一条**进行中**的）。
 * 产品侧据此先写一行 running，跑完再用同一个 workKey 的下一版写终态。
 */
export function setGroupSelfTestStartSink(next: ((roomName: string) => Promise<void> | void) | undefined): void {
  startSink = next
}

/** 过程中每一步的状态描述（建群中 / 已点名 / 等交接）：全部写进**同一条**列表项。 */
let progressSink: ((roomName: string, detail: string) => Promise<void> | void) | undefined

export function setGroupSelfTestProgressSink(next: ((roomName: string, detail: string) => Promise<void> | void) | undefined): void {
  progressSink = next
}

export async function deliverGroupSelfTestProgress(roomName: string, detail: string): Promise<boolean> {
  if (progressSink === undefined) return false
  await progressSink(roomName, detail)
  return true
}

export async function deliverGroupSelfTestStart(roomName: string): Promise<boolean> {
  if (startSink === undefined) return false
  await startSink(roomName)
  return true
}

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
