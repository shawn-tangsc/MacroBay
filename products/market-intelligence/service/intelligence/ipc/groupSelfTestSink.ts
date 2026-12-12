/**
 * 「测试群能力」自测结果的**产品侧落点**（2026-12-12，Chief A 案）。
 *
 * 为什么要有这一层：自测跑在平台层（`platform/desktop/main/bypassEmbed`），而写 `mi_work_log`
 * 与推送到读者通道都是**产品**的事——平台直接拿 `workLogStore` 就是越界（平台不许 import 产品）。
 * 所以反过来：产品在启动时注册一个 sink，平台把结果交过来；平台不碰产品数据。
 *
 * 口径：
 * 1. 只有注册了 sink 才会写记录/推送；没注册就只回结果——**不假装写过**；
 * 2. 每个成员的结论各写一行（step=final、status=succeeded、带 object 与一句摘要）；
 * 3. 整单结论推一条到已启用通道，成功与失败都推；
 * 4. 写失败/推失败不许把自测判成失败——自测的结论是自测自己的事实，记录只是附带。
 */
export type GroupSelfTestStepResult = Readonly<{
  /** 这一步是谁干的（生肖主人的 actorKey，如 zodiac-snake）；平台已经解析好，这里不再猜。 */
  actorKey: string
  /** 一句真事实（如「编号 1 已交」）；不许为空，空就不写这一行。 */
  summary: string
}>

export type GroupSelfTestOutcome = Readonly<{
  roomName: string
  ok: boolean
  detail: string
  seconds: number
  steps: readonly GroupSelfTestStepResult[]
}>

export type GroupSelfTestSink = (outcome: GroupSelfTestOutcome) => Promise<void> | void

let sink: GroupSelfTestSink | undefined

/** 装配根在产品侧启动时调一次；重复注册以后一次为准（幂等）。 */
export function registerGroupSelfTestSink(next: GroupSelfTestSink | undefined): void {
  sink = next
}

/** 平台侧把结果交给它；没有注册就返回 `delivered:false`，调用方据此不声称「已写记录」。 */
export async function deliverGroupSelfTestOutcome(
  outcome: GroupSelfTestOutcome
): Promise<Readonly<{ delivered: boolean }>> {
  if (sink === undefined) return Object.freeze({ delivered: false })
  await sink(outcome)
  return Object.freeze({ delivered: true })
}

/** 用例用：清空注册，避免测试间互相污染（生产路径没有第二个写者）。 */
export function forgetGroupSelfTestSink(): void {
  sink = undefined
}
