/**
 * 生成收口时的**发布兜底**（2026-12-25 §9.15；用户报「帖子生成了却没出现在已发」）。
 *
 * 主路径仍是巳蛇在审标题过后自己调 `publish_channel_post`；这里只兜底：收口结论是 succeeded、
 * 稿已齐（`draftReadyOf`）且这一单还没发布过 → 用最终快照的标题/正文调**同一个发布核心**
 * （`publishChannelPostCore`，同一 workKey、巳蛇署名与发送者头）。顺序必须在结束通知之前：
 * 成功 → 结束通知见 `wasPostPublishedOf` 跳过（不重复发、不重复记）；失败/无通道 → 把收口结论
 * 改判 failed（detail「没发出去：<原因>」），不标已发，走失败通知。
 *
 * 判据只用现有流程状态与形状（不读内容、不加词表/阈值）：审稿判不发/驳回/未成稿不发布。
 */
import type { GroupTaskFinish, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { publishChannelPostCore, type PublishChannelPostResult } from '@platform/channels/publishChannelPostCore'

import type { PostGenerationMaterial } from './postGenerationMaterial'
import { textAtOf } from './postGenerationNaming'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { draftReadyOf } from './postGenerationReview'
import { pushFinishOnce, type DeliveryState } from './postGenerationDelivery'
import type { PostNotificationDraft } from './postGenerationNotifier'

/** 发布失败时给读者/记录的那一句的前缀（原因用读者看得懂的话，不带内部码）。 */
export const PUBLISH_FAILURE_PREFIX = '没发出去：'

export function publishFailureDetailOf(reason: string): string {
  return `${PUBLISH_FAILURE_PREFIX}${reason}`
}

/** 发布核心的结果 → 人话原因（不把 code/status 原样抛给读者）。 */
export function publishFailureReasonOf(outcome: PublishChannelPostResult): string {
  if (outcome.code === 'empty-post') return '没有可发布的成稿'
  if (outcome.code === 'not-configured') return '发布通道未接上'
  if (outcome.code === 'handler-error') return '发布时出错'
  if (outcome.status === 'no-channel') return '没有启用的通道'
  return '通道没发出去'
}

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

type PublishOutcome = Readonly<{ ok: true }> | Readonly<{ ok: false; detail: string }>

/** 稿齐才发布：用最终快照的标题/正文调同一发布核心；未成稿/驳回/审稿判不发不发布。 */
async function publishIfReadyOf(run: GroupTaskRun, log?: LogFn): Promise<PublishOutcome> {
  const ready = draftReadyOf({ draft: textAtOf(run, 7), draftReview: textAtOf(run, 8), title: textAtOf(run, 9) })
  if (!ready) return { ok: true }
  const snapshot = postSnapshotOfRunStepsOf(run.steps)
  const text = `${snapshot.title.trim()}\n\n${snapshot.body.trim()}`
  let outcome: PublishChannelPostResult
  try {
    outcome = await publishChannelPostCore({ requestKey: run.workKey, text })
  } catch (error) {
    log?.('warn', 'post-generation-auto-publish', { order: run.workKey, message: error instanceof Error ? error.message : String(error) })
    outcome = { ok: false, code: 'handler-error' }
  }
  if (outcome.ok) {
    log?.('info', 'post-generation-auto-publish', {
      order: run.workKey, status: outcome.status ?? 'sent',
      ...(outcome.skipped === undefined ? {} : { skipped: outcome.skipped })
    })
    return { ok: true }
  }
  log?.('warn', 'post-generation-auto-publish', {
    order: run.workKey, ok: false,
    ...(outcome.code === undefined ? {} : { code: outcome.code }),
    ...(outcome.status === undefined ? {} : { status: outcome.status })
  })
  return { ok: false, detail: publishFailureDetailOf(publishFailureReasonOf(outcome)) }
}

/**
 * 收口兜底发布：成功返回原 finish；失败把同一个 finish 对象改判 failed（让运行时终态版与最终版
 * 都写 failed）并返回改判后的结论。未成稿/驳回/失败不发布。
 */
export async function publishAtFinishOf(input: Readonly<{
  finish: GroupTaskFinish
  run: GroupTaskRun
  log?: LogFn
}>): Promise<GroupTaskFinish> {
  const { finish, run } = input
  if (finish.status !== 'succeeded') return finish
  const outcome = await publishIfReadyOf(run, input.log)
  if (outcome.ok) return finish
  const detail = outcome.detail
  // 改判同一 finish 对象：finishWithOf 写的运行时终态版与 recordAfterRunOf 最终版都以改判后的结论为准。
  Object.assign(finish, { status: 'failed', detail })
  return { ...finish, status: 'failed', detail }
}

/**
 * 运行时走 `complete` 收口（没经过 push 回调）时的同一兜底：成功返回原结论；发布失败改判 failed。
 */
export async function publishFinalAtRunEndOf(input: Readonly<{
  final: Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
  run: GroupTaskRun
  log?: LogFn
}>): Promise<Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>> {
  if (input.final.status !== 'succeeded') return input.final
  const outcome = await publishIfReadyOf(input.run, input.log)
  return outcome.ok ? input.final : { status: 'failed', summary: outcome.detail }
}

/**
 * 收口时唯一顺序：先兜底发布（必要时改判），再走既有结束通知（成功已发布 → 通知自动跳过）。
 */
export async function settleFinishPushOf(input: Readonly<{
  finish: GroupTaskFinish
  run: GroupTaskRun
  material: PostGenerationMaterial
  push?: (draft: PostNotificationDraft) => Promise<unknown>
  log?: LogFn
}>): Promise<Readonly<{ finish: GroupTaskFinish; pushState: DeliveryState }>> {
  const settled = await publishAtFinishOf({
    finish: input.finish, run: input.run,
    ...(input.log === undefined ? {} : { log: input.log })
  })
  const pushState = await pushFinishOnce({
    finish: settled, run: input.run, material: input.material,
    ...(input.push === undefined ? {} : { push: input.push }),
    log: (message) => input.log?.('warn', 'post-generation-push-failed', { message })
  })
  return { finish: settled, pushState }
}
