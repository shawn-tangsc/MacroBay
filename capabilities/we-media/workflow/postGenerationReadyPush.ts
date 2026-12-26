/**
 * §9.40 成稿即推手机：成稿（ready）写成后走既有手机通知出口推一次成品。
 *
 * 只推一次：已有 readyPush（或已发布）不再推；失败不改 ready、不重试、不轮询；
 * 推送结果只记 `payload.readyPush` 与具名日志，不写 `payload.delivery`（那是发布确认轴）。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { appendReadyPushStreamLineOf } from '../candidates/streamLines'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import {
  postGenerationNotificationOf,
  postGenerationNotificationOfPost,
  postGenerationTitleOf,
  type PostNotificationDraft
} from './postGenerationNotifier'

export type ReadyPush = Readonly<{
  state: 'sent' | 'failed' | 'no-channel'
  channel: 'phone'
  at: string
  reason?: string
}>

export type ReadyPushNotification =
  | Readonly<{ kind: 'run'; run: GroupTaskRun; material: PostGenerationMaterial }>
  | Readonly<{ kind: 'post'; title: string; body: string }>

export type ReadyPushLog = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

type ReadableWorkLog = Partial<Pick<PostWorkLogStorePort, 'detail'>>

/** 最新一版 payload（读不到/没接线返回 undefined，不猜）。 */
export function latestPostPayloadOf(
  workLog: ReadableWorkLog | undefined,
  workKey: string
): Readonly<Record<string, unknown>> | undefined {
  if (workLog?.detail === undefined || workKey.trim() === '') return undefined
  try {
    const latest = workLog.detail(workKey).items.at(-1)
    return latest?.payload === undefined ? undefined : latest.payload as Readonly<Record<string, unknown>>
  } catch {
    return undefined
  }
}

function publishedOf(workKey: string, latestPayload: Readonly<Record<string, unknown>> | undefined): boolean {
  if (wasPostPublishedOf(workKey) || persistedPostPublishedOf(workKey) !== undefined) return true
  const delivery = latestPayload?.delivery
  if (delivery !== null && typeof delivery === 'object') {
    const state = (delivery as Record<string, unknown>).state
    if (state === 'sent' || state === 'unconfirmed') return true
  }
  return false
}

function hasReadyPushOf(latestPayload: Readonly<Record<string, unknown>> | undefined): boolean {
  return latestPayload !== undefined
    && Object.prototype.hasOwnProperty.call(latestPayload, 'readyPush')
    && latestPayload.readyPush !== undefined
}

/**
 * 成稿刚写成（发帖库 ready、候选 used）后调用；返回 undefined ＝ 已有 readyPush/已发布/无需记录。
 * 只按记录与发帖库事实幂等；不改工作流结论、不改发帖库、不写 attempt。
 */
export async function pushReadyPhoneOf(input: Readonly<{
  workKey: string
  notification: ReadyPushNotification
  push?: (draft: PostNotificationDraft) => Promise<unknown> | unknown
  latestPayload?: Readonly<Record<string, unknown>>
  now?: () => string
  log?: ReadyPushLog
}>): Promise<ReadyPush | undefined> {
  if (hasReadyPushOf(input.latestPayload) || publishedOf(input.workKey, input.latestPayload)) return undefined
  const at = input.now?.() ?? new Date().toISOString()
  const title = input.notification.kind === 'run'
    ? postGenerationTitleOf(input.notification.run)
    : input.notification.title
  const writeStream = (state: ReadyPush['state'], reason?: string): void => {
    try {
      appendReadyPushStreamLineOf({
        title,
        state,
        ...(reason === undefined || reason === '' ? {} : { reason })
      })
    } catch (error) {
      input.log?.('warn', 'post-ready-push-stream-failed', {
        order: input.workKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  if (input.push === undefined) {
    input.log?.('warn', 'post-ready-push-no-channel', { order: input.workKey, reason: 'no-push-configured' })
    writeStream('no-channel')
    return Object.freeze({ state: 'no-channel', channel: 'phone', at, reason: 'no-push-configured' })
  }
  try {
    const draft = input.notification.kind === 'run'
      ? postGenerationNotificationOf({
          run: input.notification.run,
          material: input.notification.material,
          at,
          delivered: true
        })
      : postGenerationNotificationOfPost({
          at,
          title: input.notification.title,
          body: input.notification.body
        })
    await input.push(draft)
    input.log?.('info', 'post-ready-push-sent', { order: input.workKey })
    writeStream('sent')
    return Object.freeze({ state: 'sent', channel: 'phone', at })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    input.log?.('warn', 'post-ready-push-failed', { order: input.workKey, reason })
    writeStream('failed', reason)
    return Object.freeze({ state: 'failed', channel: 'phone', at, reason })
  }
}
