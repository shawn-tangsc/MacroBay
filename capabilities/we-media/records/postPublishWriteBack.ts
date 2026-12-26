/**
 * 发布（sent/unconfirmed/failed/no-channel）→ 把成品与投递状态写回**这一单的记录**
 * （用户 2026-12-14 真机：稿发出去了，记录里 `payload.post` 仍是空的，结论就写成「成稿未成」；
 * §9.15：失败/无通道也要写回，记录不再留空壳）。
 *
 * 为什么在这一处：`publish_channel_post` 是巳蛇自己调的发布口，它成功那一刻才是「成品定下来」的时刻；
 * 平台侧只留一个 recordHook 端口（`setPublishChannelPostRecordHook`），写记录归产品。
 *
 * 三条边界：
 * ```
 * ① 只在 postgen 链上写：requestKey 是这一单的 workKey；不是 postgen 或库里没有这条链就不碰。
 * ② 以最新一版 payload 为底合并：schema／steps／plan／素材／大纲／审稿全部继承，只补 post 与 delivery。
 * ③ 幂等：最新一版已经有同样的 post 正文且 delivery 同态就不再写一版（失败重试不重复插）。
 * ```
 */
import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf, type WorkLogAiActionStatus } from '@platform/agent-hall/contracts/workLog'
import { persistedPostPublishedOf } from '@platform/channels/channelPostDeliveryOnce'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { appendNextVersion } from '../contracts/versionedAppend'
import { roomIdOfRecord, tokenPatchOf, tokenStepsOf } from '../contracts/postTokenFields'
import { effectivePostForRecordWriteOf } from '../contracts/postGenerationPost'

export type PublishRecordLike = Readonly<{
  requestKey: string
  title: string
  body: string
  status: string
  at: number
}>

/** 发布状态 → 投递四值（既有口径：sent／failed／unconfirmed／no-channel）。 */
export function deliveryStateOfPublish(status: string): 'sent' | 'failed' | 'unconfirmed' | 'no-channel' {
  if (status === 'sent') return 'sent'
  if (status === 'unconfirmed') return 'unconfirmed'
  if (status === 'no-channel') return 'no-channel'
  return 'failed'
}

/**
 * 把成品补写进这一单最新一版。返回 true＝真的写了一版（用例据此断言）。
 * 读不到链、不是 postgen、或已经写过同样内容 → false（不新建、不重复写）。
 */
export function writeBackPublishedPost(
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog' | 'detail'>,
  record: PublishRecordLike
): boolean {
  const workKey = record.requestKey.trim()
  if (!workKey.startsWith('postgen:')) return false
  let latest: ReturnType<PostWorkLogStorePort['detail']>['items'][number] | undefined
  try {
    latest = workLog.detail(workKey).items.at(-1)
  } catch {
    return false
  }
  if (latest === undefined) return false
  const base = (latest.payload ?? {}) as Record<string, unknown>
  const delivery = { state: deliveryStateOfPublish(record.status), channel: 'phone', at: new Date(record.at).toISOString() }
  const post = { title: record.title.trim(), body: record.body.trim() }
  const previousPost = base.post as { title?: unknown; body?: unknown } | undefined
  const previousDelivery = base.delivery as { state?: unknown } | undefined
  if (previousPost?.body === post.body && previousDelivery?.state === delivery.state) return false
  const published = persistedPostPublishedOf(workKey)
  const effectivePost = effectivePostForRecordWriteOf({
    latestPost: base.post,
    incomingPost: post,
    publishedPost: published?.post,
    published: published !== undefined,
    authority: 'publish'
  })
  const at = new Date(record.at).toISOString()
  try {
    appendNextVersion(workLog, {
      workKey,
      revision: latest.revision + 1,
      actorKey: latest.actorKey,
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      streamLine: false,
      // 稿已经发出去＝这一单成了；投递是另一条轴，只写 delivery（用户 2026-12-14）。
      status: unifiedWriteStatusOf(delivery.state === 'sent' || delivery.state === 'unconfirmed' ? 'succeeded' : latest.status),
      occurredAt: at,
      recordedAt: at,
      titleKey: latest.titleKey,
      titleParams: latest.titleParams as Readonly<Record<string, string | number | boolean | null>>,
      detailRef: latest.detailRef as Readonly<Record<string, unknown>>,
      payload: {
        ...base, // 继承 steps／schema／plan／materialSheet／outline／reviews／judgement
        // 成功写回也要带整单 token：base 可能还停在 running 版（那时不写 token）。
        ...tokenPatchOf(base, roomIdOfRecord({ detailRef: latest.detailRef as Record<string, unknown>, ...base }), tokenStepsOf(base)),
        ...(effectivePost === undefined ? {} : { post: effectivePost }),
        delivery,
        publishedAt: at
      }
    }, { throwOnFailure: true })
    return true
  } catch {
    return false
  }
}

/**
 * §9.40 用户点「发送」＝确认已发：发帖库已 published 后，在工作记录追加确认版。
 * 只改 `delivery`（sent / confirm / user-confirmed-send）并留 `confirmedAt`/`sentConfirmedBy`；
 * 继承最新 payload/post/tokens/readyPush，不动 post、不写 postAuthority、不写 sent attempt。
 */
export function writeConfirmedPublishedPost(
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog' | 'detail'>,
  input: Readonly<{ postId: string; at: number }>
): boolean {
  const workKey = input.postId.trim()
  if (!workKey.startsWith('postgen:')) return false
  let latest: ReturnType<PostWorkLogStorePort['detail']>['items'][number] | undefined
  try {
    latest = workLog.detail(workKey).items.at(-1)
  } catch {
    return false
  }
  if (latest === undefined) return false
  const base = (latest.payload ?? {}) as Record<string, unknown>
  const at = new Date(input.at).toISOString()
  const delivery = { state: 'sent', channel: 'confirm', at, reason: 'user-confirmed-send' }
  const previous = base.delivery
  if (previous !== null && typeof previous === 'object'
    && (previous as Record<string, unknown>).state === 'sent'
    && (previous as Record<string, unknown>).channel === 'confirm') return false
  try {
    appendNextVersion(workLog, {
      workKey,
      revision: latest.revision + 1,
      actorKey: latest.actorKey,
      eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      streamLine: false,
      status: unifiedWriteStatusOf('succeeded'),
      occurredAt: at,
      recordedAt: at,
      titleKey: latest.titleKey,
      titleParams: latest.titleParams as Readonly<Record<string, string | number | boolean | null>>,
      detailRef: latest.detailRef as Readonly<Record<string, unknown>>,
      payload: {
        ...base,
        delivery,
        confirmedAt: at,
        sentConfirmedBy: 'user'
      }
    }, { throwOnFailure: true })
    return true
  } catch {
    return false
  }
}
