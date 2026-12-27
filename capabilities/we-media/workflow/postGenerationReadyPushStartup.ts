/**
 * §9.51.5 一次性启动补推：只处理经修复记录（Form A 补终审 / §9.55 收口误判修复）补齐的成稿。
 *
 * 启动时扫一遍最近 postgen 记录：最新版 succeeded、带白名单内的 `correction.kind`
 * （`finish-snapshot-missing-final` / `final-ready-auto-failed`）、
 * 有成品 title/body、尚无 `readyPush`、未发布 → 走既有成稿即推手机出口 `pushReadyPhoneOf` 补推一次，
 * 并按实态（sent/failed）追加同一 workKey 一版 succeeded 记录写 `readyPush`。
 * 普通 ready、已有 readyPush（含 failed/no-channel）、已发布、无端口、缺 post、非 succeeded 一律不推；
 * 不新增 job/定时器/服务/表/通道。
 */
import type { WorkLogEntryInput } from '@platform/agent-hall/contracts/workLog'
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '@platform/agent-hall'
import { persistedPostPublishedOf, wasPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'

import { postTitleOf } from '../contracts/postGenerationPost'
import { appendMergedVersion } from '../contracts/versionedAppend'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import type { PostNotificationDraft } from './postGenerationNotifier'
import { pushReadyPhoneOf, type ReadyPushLog } from './postGenerationReadyPush'

export const CORRECTION_READY_PUSH_KINDS = Object.freeze([
  'finish-snapshot-missing-final',
  'final-ready-auto-failed'
] as const)

type StartupWorkLog = Pick<PostWorkLogStorePort, 'appendWorkLog' | 'detail' | 'list'>

export async function pushCorrectionReadyOnStartup(input: Readonly<{
  workLog: StartupWorkLog
  /** 已包装 eventTypeId/producerId 的既有通知提交口；不传＝不推（不记假 no-channel）。 */
  push?: (draft: PostNotificationDraft) => Promise<unknown> | unknown
  log?: ReadyPushLog
  listLimit?: number
}>): Promise<readonly string[]> {
  const appended: string[] = []
  const push = input.push
  if (push === undefined) {
    input.log?.('warn', 'post-ready-push-correction-skipped', { reason: 'no-push-port' })
    return appended
  }
  let page: ReturnType<StartupWorkLog['list']>
  try {
    page = input.workLog.list({ limit: input.listLimit ?? 100 })
  } catch (error) {
    input.log?.('warn', 'post-ready-push-correction-scan-failed', {
      message: error instanceof Error ? error.message : String(error)
    })
    return appended
  }
  const seen = new Set<string>()
  for (const listed of page.items) {
    const workKey = listed.workKey
    if (seen.has(workKey) || !workKey.startsWith('postgen:')) continue
    seen.add(workKey)
    try {
      const items = input.workLog.detail(workKey).items
      const latest = items.at(-1)
      if (latest === undefined || latest.status !== 'succeeded') continue
      const payload = (latest.payload ?? {}) as Readonly<Record<string, unknown>>
      const correction = payload.correction
      const kind = correction !== null && typeof correction === 'object'
        ? (correction as Readonly<Record<string, unknown>>).kind
        : undefined
      if (
        !CORRECTION_READY_PUSH_KINDS.includes(kind as (typeof CORRECTION_READY_PUSH_KINDS)[number])
      ) continue
      if (Object.prototype.hasOwnProperty.call(payload, 'readyPush')) continue
      if (wasPostPublishedOf(workKey) || persistedPostPublishedOf(workKey) !== undefined) continue
      const post = payload.post
      const rawTitle = post !== null && typeof post === 'object'
        ? (post as Readonly<Record<string, unknown>>).title
        : undefined
      const rawBody = post !== null && typeof post === 'object'
        ? (post as Readonly<Record<string, unknown>>).body
        : undefined
      const title = typeof rawTitle === 'string' ? postTitleOf(rawTitle) : undefined
      const body = typeof rawBody === 'string' ? rawBody.trim() : ''
      if (title === undefined || body === '') {
        input.log?.('warn', 'post-ready-push-correction-skipped', { order: workKey, reason: 'post-unavailable' })
        continue
      }
      const readyPush = await pushReadyPhoneOf({
        workKey,
        notification: { kind: 'post', title, body },
        push,
        latestPayload: payload,
        ...(input.log === undefined ? {} : { log: input.log })
      })
      if (readyPush === undefined) continue
      const at = readyPush.at
      const entry: WorkLogEntryInput = {
        workKey,
        revision: latest.revision + 1,
        actorKey: latest.actorKey,
        eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
        status: unifiedWriteStatusOf('succeeded'),
        occurredAt: at,
        recordedAt: at,
        titleKey: latest.titleKey,
        titleParams: latest.titleParams as Readonly<Record<string, string | number | boolean | null>>,
        detailRef: latest.detailRef,
        streamLine: false,
        payload: { ...payload, readyPush }
      }
      const revision = appendMergedVersion(input.workLog, entry, (latestPayload) => {
        const base = latestPayload ?? payload
        if (base.readyPush !== undefined) return base
        return { ...base, readyPush }
      }, {
        ...(input.log === undefined ? {} : { log: (event, fields) => input.log?.('warn', event, fields) })
      })
      if (revision === undefined) {
        input.log?.('warn', 'post-ready-push-correction-record-failed', { order: workKey, state: readyPush.state })
        continue
      }
      input.log?.('info', 'post-ready-push-correction-recorded', { order: workKey, revision, state: readyPush.state })
      appended.push(workKey)
    } catch (error) {
      input.log?.('warn', 'post-ready-push-correction-failed', {
        order: workKey,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return appended
}
