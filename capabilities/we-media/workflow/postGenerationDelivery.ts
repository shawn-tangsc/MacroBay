/**
 * 「生成帖子」这条线给运行时的**唯一收口出口**（用户 2026-12-14：业务显式调 finish，通用只执行）。
 *
 * 两件事，都只有一处：
 * 1. `businessFinishOf`：业务判据成立才给结论（状态/理由/推送内容全由业务给）；
 * 2. `pushFinishOnce`：按业务给的内容推一次，结果交回业务写 delivery 版本（失败不改写业务结论）。
 * 运行时不做任何业务判断，也不拼任何文案。
 */
import type { GroupTaskFinish, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'
import type { PostNotificationDraft } from '@capabilities/we-media'

import type { PostGenerationMaterial } from '@capabilities/we-media'
import { postGenerationBodyOf, postGenerationNotificationOf, postGenerationTitleOf } from '@capabilities/we-media'

/** 推送结局（业务写在 delivery 版本里；早退没走 finish 时由调用方另给）。 */
export type DeliveryState = Readonly<Record<string, unknown>>

/** 业务判据成立才返回；判据本身就是业务给的（`settled`/`giveUp`/驳回/回执）。 */
export function businessFinishOf(input: Readonly<{
  run: GroupTaskRun
  final: Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
  settled: Readonly<{ settled: boolean; giveUp?: boolean }> | undefined
  hasReceipt: boolean
  material: PostGenerationMaterial
}>): GroupTaskFinish | undefined {
  const done = input.settled?.settled === true || input.settled?.giveUp === true
    || input.final.status === 'refused' || input.hasReceipt
  if (!done) return undefined
  const delivered = input.final.status === 'succeeded'
  return {
    status: input.final.status,
    detail: input.final.summary,
    push: {
      title: postGenerationTitleOf(input.run),
      body: postGenerationBodyOf(input.run, { delivered, failureDetail: input.final.summary })
    }
  }
}

/** 唯一推送：只发一次；拿不到通道记 `no-channel`，失败记原因——都不改写业务结论。 */
export async function pushFinishOnce(input: Readonly<{
  finish: GroupTaskFinish
  run: GroupTaskRun
  material: PostGenerationMaterial
  push?: (draft: PostNotificationDraft) => Promise<unknown>
  log?: (message: string) => void
}>): Promise<DeliveryState> {
  if (input.push === undefined || input.run.workKey === '') return { state: 'none', reason: 'no-channel' }
  /**
   * 同一单只投一次（2026-12-14 真机：频道里出现两条）：巳蛇已经用 `publish_channel_post` 把这一篇
   * 发到频道了，结束通知就不再往通道推第二份（记录里照记「已发出」，因为它确实发出去了）。
   */
  if (input.finish.status === 'succeeded'
    && (wasPostPublishedOf(input.run.workKey) || persistedPostPublishedOf(input.run.workKey) !== undefined)) {
    return { state: 'sent', reason: 'already-published', at: new Date().toISOString() }
  }
  // §9.34：成功收口默认成稿（ready），不把稿件推到读者通道；用户点「发送」才发布。
  if (input.finish.status === 'succeeded') return { state: 'none', reason: 'awaiting-send' }
  if (input.finish.push === undefined) return { state: 'none', reason: 'no-draft' }
  try {
    await input.push(postGenerationNotificationOf({
      run: input.run,
      material: input.material,
      at: new Date().toISOString(),
      delivered: false,
      failureDetail: input.finish.detail
    }))
    return { state: 'sent', at: new Date().toISOString() }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    input.log?.(message)
    return { state: 'failed', reason: message, at: new Date().toISOString() }
  }
}
