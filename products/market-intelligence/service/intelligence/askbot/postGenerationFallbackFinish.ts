/**
 * 兜底收口时的**记录写入**（用户 2026-12-14：「report_finished 小道童也要兜底，如果前面业务调用没成功，
 * 小道童就要兜底调用」）。
 *
 * 真机那单：稿子早写完了，平台却没挂上这单的记录，`submit_delivery` / `publish_channel_post` 都只认单号，
 * 小道童调 `report_finished` 又被拒「现在没有在跑的单」——整单永远收不了尾、稿子烂在群里。
 *
 * 边界（只代劳「上报」这一步，不代业务产出）：
 * ```
 * ① 不写稿、不改稿：正文取群里最后一版原文，**逐字**存进 `payload.news.body`（零处理）；
 * ② 不换署名：记录仍挂这条业务线的属主（巳蛇 zodiac-snake），只在 payload/detail 里标是谁代报的；
 * ③ 只补一条：同一群只补一次（幂等在平台那边按群名判，这里不再加一份）。
 * ```
 */
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import {
  setFallbackFinishPort,
  setFinishStateProbe,
  type ExistingFinishState,
  type FallbackFinishResult,
  type FallbackFinishRequest
} from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationFinishReports'

import { postBodyOfStep } from '../../../contracts/postGenerationPost'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from '../store/workLogStore'
import { POST_GENERATION_EVENT_TYPE_ID } from './postGenerationNotifier'

/** 兜底要读已有记录（list/detail）：写新版本必须以这一单最新一版的 payload 为底合并。 */
type FallbackWorkLog = Pick<WorkLogStore, 'appendWorkLog'> & Partial<Pick<WorkLogStore, 'list' | 'detail'>>

type SubmitNotification = (request: NotificationSubmitRequest) => Promise<unknown> | unknown

/** 这条业务线的属主（兜底记录仍挂它名下，不换署名）。 */
const SNAKE_ACTOR_KEY = 'zodiac-snake'

/** 兜底补记那句话（可见文案由 i18n 渲染，这里只作 detail 的明确来源）。 */
export const FALLBACK_RECORD_NOTE = '小道童兜底补记（业务侧未上报）'
/** 显式传入时写明这版是谁总结的（用户 2026-12-14：以传入为准，记录里要写清「由小道童兜底总结」）。 */
export const SUMMARY_NOTE = '｜由小道童兜底总结'

/** 这一群已有的 postgen 记录链（按群名在最近记录里找一条；找不到返回 undefined，不猜）。 */
function existingChainOf(workLog: FallbackWorkLog, roomName: string): string | undefined {
  const list = workLog.list
  if (list === undefined) return undefined
  try {
    const page = list({ limit: 100 })
    const prefix = `postgen:${roomName}@`
    return page.items.find((item) => item.workKey.startsWith(prefix))?.workKey
  } catch {
    return undefined
  }
}

/** 这一单最新一版的 payload（读不到返回 undefined；调用方按空对象处理）。 */
function latestPayloadOf(workLog: FallbackWorkLog, workKey: string): Readonly<Record<string, unknown>> | undefined {
  const detail = workLog.detail
  if (detail === undefined) return undefined
  try {
    return detail(workKey).items.at(-1)?.payload
  } catch {
    return undefined
  }
}

/** 正文没取到时的标注（缺就如实标缺，不编）。 */
export const BODY_MISSING_NOTE = '｜正文未取到（业务侧未上报）'

/** 群名第三段去掉末尾时刻 → 记录的对象（与正常记录同一句式）。 */
export function objectOfRoomNameOf(roomName: string): string {
  const parts = roomName.split('·').map((part) => part.trim())
  const third = parts.length >= 3 ? parts[2]! : roomName.trim()
  const withoutClock = third.replace(/\s+\d{2}:\d{2}:\d{2}$/u, '').trim()
  return `关于〈${withoutClock === '' ? roomName.trim() : withoutClock}〉的帖子`
}

/** 产品启动时注册进平台（记录写入归产品；平台不碰库）。 */
export function wirePostGenerationFallbackFinish(
  workLog: Pick<WorkLogStore, 'appendWorkLog' | 'list'>,
  submitNotification?: SubmitNotification,
  log?: (event: string, fields?: Record<string, unknown>) => void
): void {
  setFallbackFinishPort(postGenerationFallbackFinishPortOf(workLog, submitNotification, log))
  // 兜底前先看业务做没做：这个查询归产品（记录与投递状态都在产品库）。
  setFinishStateProbe(postGenerationFinishStateOf(workLog))
}

/**
 * 这一单现在的样子（只读）：业务已收口 / 已兜底过 / 稿已发出 / 还在跑 / 没记录。
 * 只按记录判：群名从 `detailRef.groupName` 或 workKey 里认（精确或前缀），不做内容判断。
 */
export function postGenerationFinishStateOf(
  workLog: Pick<WorkLogStore, 'list'>
): (input: Readonly<{ roomName: string }>) => ExistingFinishState {
  return (input) => {
    const wanted = input.roomName.trim()
    if (wanted === '') return 'none'
    let page: ReturnType<WorkLogStore['list']>
    try {
      page = workLog.list({ limit: 100 })
    } catch {
      return 'none'
    }
    const hit = page.items.find((item) => {
      const detailRef = item.detailRef as Record<string, unknown>
      const groupName = typeof detailRef.groupName === 'string' ? detailRef.groupName.trim() : ''
      const fromKey = item.workKey.includes(':') ? item.workKey.slice(item.workKey.indexOf(':') + 1) : item.workKey
      const keyName = fromKey.includes('@') ? fromKey.slice(0, fromKey.lastIndexOf('@')) : fromKey
      return groupName === wanted || keyName === wanted || groupName.startsWith(wanted) || keyName.startsWith(wanted)
    })
    if (hit === undefined) return 'none'
    const payload = (hit.payload ?? {}) as Record<string, unknown>
    if (payload.fallback !== undefined) return 'fallback-done'
    if (hit.status === 'succeeded' || hit.status === 'refused' || hit.status === 'failed') return 'business-done'
    const delivery = payload.delivery as Record<string, unknown> | undefined
    if (delivery?.state === 'sent') return 'delivered'
    return 'running'
  }
}

export function postGenerationFallbackFinishPortOf(
  workLog: FallbackWorkLog,
  submitNotification?: SubmitNotification,
  log?: (event: string, fields?: Record<string, unknown>) => void
): (request: FallbackFinishRequest) => FallbackFinishResult {
  return (request) => {
    const at = new Date(request.at).toISOString()
    /**
     * 不加空壳（真机 1970）：这一单已经有记录链就用**同一条 workKey**，并以它最新一版的 payload 为底合并；
     * 只有真的没有链才新建一条。
     */
    const existingKey = existingChainOf(workLog, request.roomName)
    const workKey = `postgen:${request.roomName}@${at}`
    const basePayload = existingKey === undefined ? {} : (latestPayloadOf(workLog, existingKey) ?? {})
    // 标题优先用上报方给的那一个（它自己总结好的）；没有再按群名取对象。
    const object = (request.title ?? '').trim() !== '' ? request.title!.trim() : objectOfRoomNameOf(request.roomName)
    const hasBody = request.body.trim() !== ''
    const bodySource = request.bodySource ?? (hasBody ? 'explicit' : 'none')
    /**
     * 两条轴分开（用户 2026-12-14：「稿子生成就算成功，没发到手机不算失败」）：
     * 终态只看**稿成不成**；推送成败另记 `delivery`，绝不改终态。驳回是合格结论，照原样。
     */
    const status: 'succeeded' | 'failed' | 'refused' = request.status === 'refused' ? 'refused' : hasBody ? 'succeeded' : 'failed'
    const pushConfigured = hasBody && submitNotification !== undefined
    const titleKey = workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction'))
      ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    try {
      workLog.appendWorkLog({
        workKey,
        revision: 1,
        actorKey: SNAKE_ACTOR_KEY,
        eventKind: 'ai-action',
        status,
        occurredAt: at,
        recordedAt: at,
        titleKey,
        titleParams: { object },
        // 证据：哪条群、谁代报的（属主仍是巳蛇，这里只记「谁代报」）。
        detailRef: { groupName: request.roomName, fallback: true, reportedBy: 'chief' },
        payload: {
          // 先继承这一单最新一版（schema／steps／plan／materialSheet／outline／reviews／judgement 全在），
          // 只覆盖终态与投递相关字段；绝不新建空壳（真机 1970 那一版就是这么丢的）。
          ...basePayload,
          kind: 'post-generation',
          // 谁代报的、正文从哪来（显式传入 / 产品记录 / 群消息 / 未取到）：回查只认这几项。
          fallback: { by: 'chief', reason: FALLBACK_RECORD_NOTE, bodySource, ...((request as { bodyAt?: number }).bodyAt === undefined ? {} : { bodyAt: (request as { bodyAt?: number }).bodyAt }) },
          // 正文逐字（零处理，不清洗、不截断）；没取到就留空串并在 fallback 里标 none，不塞假正文。
          news: { itemId: '', title: object, body: request.body, publishedAt: '' },
          // 推送与详情读这一份：切稿只走既有那一处（去掉【正文】/【回执】标记，不读就不改）。
          post: (basePayload.post as Record<string, unknown> | undefined)?.body !== undefined && request.body.trim() === ''
            ? basePayload.post
            : { title: object, body: postBodyOfStep(request.body) },
          // 投递是独立的第二轴：这里是「已交给通知系统、结果未知」（fire-and-forget），不写 sent。
          delivery: pushConfigured
            ? { state: 'unconfirmed', channel: 'phone', at, reason: 'settled-by-fallback' }
            : { state: 'no-channel', channel: 'phone', at: null, reason: hasBody ? 'no-push-configured' : 'no-post' },
          detail: `${request.detail}｜${FALLBACK_RECORD_NOTE}${bodySource === 'explicit' ? SUMMARY_NOTE : ''}${hasBody ? '' : BODY_MISSING_NOTE}`
        }
      })
      // 有正文才推（推送就是把成品发出去）；没有正文只收口、不假装有稿。
      if (hasBody && submitNotification !== undefined) {
        void Promise.resolve(submitNotification({
          eventTypeId: POST_GENERATION_EVENT_TYPE_ID,
          producerId: 'market-intelligence',
          dedupeVars: { builder: 'template', vars: { runAt: at } },
          titleParams: { title: object },
          bodyParams: { body: request.body },
          actions: [],
          occurredAt: at
        })).catch(() => undefined)
      }
      log?.('post-generation-fallback-recorded', { order: workKey, status, reportedStatus: request.status, bodySource, pushed: pushConfigured })
      return { ok: true, order: workKey, duplicate: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, reason: `append-failed:${message}` }
    }
  }
}
