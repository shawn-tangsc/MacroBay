/**
 * 生成收口时的**发布兜底**（2026-12-25 §9.15；用户报「帖子生成了却没出现在已发」）。
 *
 * 主路径仍是巳蛇在终审过后自己调 `publish_channel_post`；这里只兜底：收口结论是 succeeded、
 * 稿已过终审（`finalReadyOf`）且这一单还没发布过 → 用最终快照的标题/正文调**同一个发布核心**
 * （`publishChannelPostCore`，同一 workKey、巳蛇署名与发送者头）。顺序必须在结束通知之前：
 * 成功 → 结束通知见 `wasPostPublishedOf` 跳过（不重复发、不重复记）；失败/无通道 → 把收口结论
 * 改判 failed（detail「没发出去：<原因>」），不标已发，走失败通知。
 *
 * 判据只用现有流程状态与形状（不读内容、不加词表/阈值）：审稿判不发/驳回/未成稿不发布。
 */
import type { GroupTaskFinish, GroupTaskMonitor, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { publishChannelPostCore, type PublishChannelPostResult } from '@platform/channels/publishChannelPostCore'

import type { PostGenerationMaterial } from './postGenerationMaterial'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { PUBLISH_VERDICT_PATTERN, finalReadyOf, reviewVerdictOf } from './postGenerationReview'
import { postTitleOf } from '../contracts/postGenerationPost'
import { publishedOutcomeOf } from './postGenerationPublished'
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

export type DeferredTerminal = Readonly<{ revision: number; object: string; summary: string; monitor?: GroupTaskMonitor }>
export type TerminalDeferState = { pushCalled: boolean; deferredTerminal?: DeferredTerminal }
export type RunRevisionLike = Readonly<{
  revision: number
  status: 'running' | 'succeeded' | 'failed' | 'refused'
  object: string
  summary: string
  monitor?: GroupTaskMonitor
}>

/**
 * 运行时 `complete` 收口会先写一版终态记录；它不经过 push 回调，所以终态版不能在发布兜底之前落盘。
 * 这里把那条终态版暂存（monitor/extra 一起），由 `recordAfterRunOf` 在发布结果确定后写**唯一**终态版
 * （revision 与运行时终态版对齐）。finishWithOf 路径的 push 回调先跑过，终态版照旧当场写。
 */
export function appendRunRevisionOf(input: Readonly<{
  state: TerminalDeferState
  current: GroupTaskRun
  revision: RunRevisionLike
  append: (current: GroupTaskRun, revision: number, status: RunRevisionLike['status'], object: string, extra?: Readonly<Record<string, unknown>>, summary?: string) => void
}>): void {
  const { state, revision } = input
  if (!state.pushCalled && revision.status !== 'running') {
    state.deferredTerminal = {
      revision: revision.revision, object: revision.object, summary: revision.summary,
      ...(revision.monitor === undefined ? {} : { monitor: revision.monitor })
    }
    return
  }
  input.append(input.current, revision.revision, revision.status, revision.object, revision.monitor === undefined ? {} : { monitor: revision.monitor }, revision.summary)
}

/**
 * 稿齐才发布：用最终快照的标题/正文调同一发布核心。
 * §9.15/§9.32：收口结论是 succeeded 但 `finalReadyOf` 为假（终审没到/没判过/稿未齐等）→ 不能记成功，
 * 改判 failed（「没发出去：没有可发布的成稿」）；不发布、不标已发。
 */
/** @deprecated §9.34 收口不再自动发布；仅旧路径/测试兼容保留，不再被 workflow/afterRun/settle 调用。 */
async function publishIfReadyOf(run: GroupTaskRun, log?: LogFn): Promise<PublishOutcome> {
  // §9.28 已发布最高优先：发帖库/持久/内存已有发布事实时直接跳过，不再因成稿判据假把已发单改判 failed。
  if (publishedOutcomeOf(run)) {
    log?.('info', 'post-generation-auto-publish', { order: run.workKey, ok: true, status: 'sent', skipped: 'already-published' })
    return { ok: true }
  }
  // §9.32 终审明确「不发」是合格结论：成功收口、不发布（不改判 failed）。
  const finalReview = run.steps.find((step) => step.index === 8)
  if (finalReview !== undefined) {
    const finalVerdict = reviewVerdictOf(finalReview.data)
    if (finalVerdict.final && !PUBLISH_VERDICT_PATTERN.test(finalVerdict.reason)) {
      log?.('info', 'post-generation-auto-publish', { order: run.workKey, ok: true, skipped: 'final-review-no-publish' })
      return { ok: true }
    }
  }
  const ready = finalReadyOf(run)
  if (!ready) {
    log?.('warn', 'post-generation-auto-publish', { order: run.workKey, ok: false, code: 'not-ready' })
    return { ok: false, detail: publishFailureDetailOf('没有可发布的成稿') }
  }
  const snapshot = postSnapshotOfRunStepsOf(run.steps)
  const finalTitle = postTitleOf(snapshot.title)
  const firstBodyLine = snapshot.body.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  if (finalTitle === undefined || finalTitle === firstBodyLine) {
    log?.('warn', 'post-generation-auto-publish', { order: run.workKey, ok: false, code: 'not-ready', reason: 'title-missing-or-body-first-line' })
    return { ok: false, detail: publishFailureDetailOf('没有可发布的成稿') }
  }
  const text = `${finalTitle}\n\n${snapshot.body.trim()}`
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
/** @deprecated §9.34 收口不再自动发布；仅旧路径/测试兼容保留，禁止在新收口路径调用。 */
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
/** @deprecated §9.34 收口不再自动发布；仅旧路径/测试兼容保留，禁止在新收口路径调用。 */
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
  // §9.34：收口不再自动发布；成稿由用户点发送。这里只走结束通知（成功通知对成稿会 awaiting-send 跳过）。
  const settled = input.finish
  const pushState = await pushFinishOnce({
    finish: settled, run: input.run, material: input.material,
    ...(input.push === undefined ? {} : { push: input.push }),
    log: (message) => input.log?.('warn', 'post-generation-push-failed', { message })
  })
  return { finish: settled, pushState }
}
