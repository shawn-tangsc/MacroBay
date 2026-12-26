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
import { postWorkLogActorOf } from '../contracts/actorDeclaration'
import {
  setFallbackFinishPort,
  setFinishStateProbe,
  type ExistingFinishState,
  type FallbackFinishResult,
  type FallbackFinishRequest
} from '@platform/ai/agent/capabilities/postGeneration'

import { postBodyOfStep } from '@capabilities/we-media'

import { WORK_LOG_UNIFIED_EVENT_KIND, unifiedWriteStatusOf } from '@platform/agent-hall'
import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import type { PostWorkLogStorePort } from '../contracts/workLogPort'
import { postFromGroupMessagesOf } from '@capabilities/we-media'
import { postGenerationNotificationOfPost, type PostNotificationDraft } from './postGenerationNotifier'
import { appendMergedVersion } from '../contracts/versionedAppend'
import { pushReadyPhoneOf } from './postGenerationReadyPush'
import { writePostReadyOf } from './postGenerationReadyPort'
import { roomIdOfRecord, tokenPatchOf, tokenStepsOf } from '../contracts/postTokenFields'
import { settleFailedPostOrderEffects } from '../candidates/candidateToolPorts'
import { fallbackFailureFieldsOf } from './postGenerationFailFields'
import { notifyFailedGroupOnce } from './postGenerationFailNotice'

/** 兜底要读已有记录（list/detail）：写新版本必须以这一单最新一版的 payload 为底合并。 */
type FallbackWorkLog = Pick<PostWorkLogStorePort, 'appendWorkLog'> & Partial<Pick<PostWorkLogStorePort, 'list' | 'detail'>>

type SubmitNotification = (draft: PostNotificationDraft) => Promise<unknown> | unknown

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

type FallbackItem = Readonly<{
  status?: string
  payload?: Readonly<Record<string, unknown>>
  detailRef?: Readonly<Record<string, unknown>>
}>

function itemsOf(workLog: FallbackWorkLog, workKey: string): readonly FallbackItem[] {
  const detail = workLog.detail
  if (detail === undefined) return []
  try {
    const page = detail(workKey)
    return Array.isArray(page.items) ? page.items as readonly FallbackItem[] : []
  } catch {
    return []
  }
}

/** §9.44：仅当最新版是停止对账 stub（status=stopped 且 payload 恰为 {reason:'startup-reconciled-unknown'}）。 */
function isStartupStubItem(item: FallbackItem | undefined): boolean {
  if (item?.status !== 'stopped') return false
  const payload = item.payload
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return false
  const keys = Object.keys(payload)
  return keys.length === 1 && keys[0] === 'reason' && payload.reason === 'startup-reconciled-unknown'
}

/** 上一完整版（只读旧版、不修改旧版本）：最近一条 payload.kind==='post-generation' 的版本。 */
function completeBaseItemOf(items: readonly FallbackItem[]): FallbackItem | undefined {
  for (let index = items.length - 2; index >= 0; index -= 1) {
    const payload = items[index]?.payload
    if (payload !== null && typeof payload === 'object' && payload.kind === 'post-generation') return items[index]
  }
  return undefined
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
  workLog: Pick<PostWorkLogStorePort, 'appendWorkLog' | 'list'>,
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
  workLog: Pick<PostWorkLogStorePort, 'list'>
): (input: Readonly<{ roomName: string }>) => ExistingFinishState {
  return (input) => {
    const wanted = input.roomName.trim()
    if (wanted === '') return 'none'
    let page: ReturnType<PostWorkLogStorePort['list']>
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
    /**
     * 重启丢单（2026-12-14 真机）：进程重启后运行时的在跑表是空的，那一单会被启动清扫标成
     * 「应用重启，单没走完」。它不是业务下的结论，兜底**仍可接手**按群里已交的几棒收口。
     */
    if (payload.restartInterrupted !== undefined) return 'restart-orphaned'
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
    /**
     * §102：平台找不到任何真实群/记录时标 syntheticGroup；合成名只作不可删标识，
     * 这里不得拿它新建假 postgen 记录、写 detailRef.groupName 或发帖行 group_name。
     */
    if (request.syntheticGroup === true) {
      log?.('post-generation-fallback-rejected', { reason: 'synthetic-group', roomName: request.roomName })
      return { ok: false, reason: 'synthetic-group' }
    }
    const at = new Date(request.at).toISOString()
    /**
     * 不加空壳（真机 1970）：这一单已经有记录链就用**同一条 workKey**，并以它最新一版的 payload 为底合并；
     * 只有真的没有链才新建一条。
     */
    const existingKey = existingChainOf(workLog, request.roomName)
    // 已有记录链就沿用它写下一版；只有真的没有链才按群名 + 时刻新建一条。
    const workKey = existingKey ?? `postgen:${request.roomName}@${at}`
    const items = existingKey === undefined ? [] : itemsOf(workLog, existingKey)
    const latestItem = items.at(-1)
    const oldStubBase = isStartupStubItem(latestItem) ? completeBaseItemOf(items) : undefined
    const baseItem = oldStubBase ?? latestItem
    const basePayload = (baseItem?.payload ?? {}) as Record<string, unknown>
    /**
     * 正文（2026-12-14 真机）：显式给的优先；没给就**按交付标记从群消息里取【正文】那一棒**，
     * 不许拿群里最后一条消息（那可能是【标题】那一棒的候选列表）。
     */
    const explicitBody = request.body.trim()
    const groupPost = explicitBody === '' && (request.groupMessages?.length ?? 0) > 0
      ? postFromGroupMessagesOf(request.groupMessages!)
      : undefined
    const bodyText = explicitBody !== '' ? request.body : (groupPost?.body ?? '')
    // 标题：上报方给的 → 群消息里【标题】那一棒的成品句 → 按群名取对象（三级，取不到才用群名）。
    const object = (request.title ?? '').trim() !== ''
      ? request.title!.trim()
      : (groupPost?.title ?? '') !== ''
        ? groupPost!.title
        : objectOfRoomNameOf(request.roomName)
    const hasBody = bodyText.trim() !== ''
    // 取不到正文就是 'none'（哪怕群里读到了消息）：记录要如实说「正文未取到」，不拿标题步凑。
    const bodySource = hasBody
      ? (request.bodySource ?? (explicitBody !== '' ? 'explicit' : 'group'))
      : 'none'
    /**
     * 两条轴分开（用户 2026-12-14：「稿子生成就算成功，没发到手机不算失败」）：
     * 终态只看**稿成不成**；推送成败另记 `delivery`，绝不改终态。驳回是合格结论，照原样。
     */
    const status: 'succeeded' | 'failed' | 'refused' = request.status === 'refused' ? 'refused' : hasBody ? 'succeeded' : 'failed'
    /**
     * 推送内容（2026-12-14 真机）：成功＝成品（标题＋正文），走与业务同一条三段构造；
     * 驳回／失败没稿，推那一句原话（「不写：<原因>」那样的句子本身）。成功但正文没取到 → 不推空稿。
     */
    // 判据用**上报方说的那一档**：上报「成功」却没拼出正文 → 推不出去（别推一句「完」冒充稿子），
    // 记录照实标失败与「正文未取到」；上报驳回／失败 → 那一句原话本身就是要给读者的内容。
    // §9.34：成功收口默认成稿（ready），不自动推读者通道；失败/驳回仍推那一句原话。
    const pushKind: 'post' | 'detail' | 'none' = request.status === 'succeeded' ? 'none' : 'detail'
    const pushConfigured = pushKind !== 'none' && submitNotification !== undefined
    const titleKey = postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction'))
      ?? postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    let writtenPayload: Record<string, unknown> | undefined
    try {
      // 真实记录里 detailRef 是独立列，不在 payload 里（架构 2026-12-25 阻断）：
      // 从 `workLog.detail(existingKey)` 最新一版的 detailRef 取 roomId，不能用 basePayload.detailRef。
      const roomId = typeof request.roomId === 'string' && request.roomId.trim() !== ''
        ? request.roomId
        : roomIdOfRecord(latestItem?.detailRef) ?? roomIdOfRecord(baseItem?.detailRef)
      const written = appendMergedVersion(workLog, {
        workKey,
        revision: 1,
        actorKey: SNAKE_ACTOR_KEY,
        eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
      streamLine: false,
        status: unifiedWriteStatusOf(status),
        occurredAt: at,
        recordedAt: at,
        titleKey,
        titleParams: { object },
        // 证据：哪条群、谁代报的（属主仍是巳蛇，这里只记「谁代报」）。
        detailRef: {
          groupName: request.roomName,
          fallback: true,
          reportedBy: 'chief',
          // 把 roomId 继续留在 detailRef 里：后续发布写回/再补记还要靠它取房间用量。
          ...(roomId === undefined ? {} : { roomId })
        }
      } as never, (latest: Readonly<Record<string, unknown>> | undefined) => {
        const tokenPatch = tokenPatchOf(latest, typeof roomId === 'string' ? roomId : undefined, tokenStepsOf(latest) ?? tokenStepsOf(basePayload))
        const failFields = status === 'failed'
          ? fallbackFailureFieldsOf({
              roomName: request.roomName,
              detail: request.detail,
              payload: basePayload,
              ...(oldStubBase === undefined ? {} : { code: 'runtime-failed' as const })
            })
          : undefined
        const merged = {
          // 先继承这一单最新一版（schema／steps／plan／materialSheet／outline／reviews／judgement 全在），
          // 只覆盖终态与投递相关字段；绝不新建空壳（真机 1970 那一版就是这么丢的）。
          ...basePayload,
          // 同一条记录有多个写者时，写这一刻库里那一版优先（读不到就只用 basePayload）。
          ...(latest ?? {}),
          ...tokenPatch,
          kind: 'post-generation',
          // 谁代报的、正文从哪来（显式传入 / 产品记录 / 群消息 / 未取到）：回查只认这几项。
          fallback: { by: 'chief', reason: FALLBACK_RECORD_NOTE, bodySource, ...((request as { bodyAt?: number }).bodyAt === undefined ? {} : { bodyAt: (request as { bodyAt?: number }).bodyAt }) },
          // 正文逐字（零处理，不清洗、不截断）；没取到就留空串并在 fallback 里标 none，不塞假正文。
          // §9.44：旧 stub 回退取上一完整版作底时保留原 news，不拿空稿覆盖事实。
          news: oldStubBase !== undefined && basePayload.news !== undefined
            ? basePayload.news
            : { itemId: '', title: object, body: bodyText, publishedAt: '' },
          // 推送与详情读这一份：切稿只走既有那一处（去掉【正文】/【回执】标记，不读就不改）。
          post: (basePayload.post as Record<string, unknown> | undefined)?.body !== undefined && bodyText.trim() === ''
            ? basePayload.post
            : { title: object, body: postBodyOfStep(bodyText) },
          // 投递是独立的第二轴：这里是「已交给通知系统、结果未知」（fire-and-forget），不写 sent。
          delivery: request.status === 'succeeded'
            ? { state: 'none', channel: 'phone', at: null, reason: 'awaiting-send' }
            : pushConfigured
              ? { state: 'unconfirmed', channel: 'phone', at, reason: 'settled-by-fallback' }
              : { state: 'no-channel', channel: 'phone', at: null, reason: hasBody ? 'no-push-configured' : 'no-post' },
          detail: oldStubBase !== undefined
            ? request.detail
            : `${request.detail}｜${FALLBACK_RECORD_NOTE}${bodySource === 'explicit' ? SUMMARY_NOTE : ''}${hasBody ? '' : BODY_MISSING_NOTE}`,
          ...(failFields === undefined ? {} : { fail: failFields })
        }
        writtenPayload = merged
        return merged
      }, { fallbackRevision: 1, throwOnFailure: true })
      if (written === undefined) throw new Error('work-log-append-failed')
      if (status === 'failed') {
        settleFailedPostOrderEffects(workKey)
        const rooms = groupTaskRooms()
        if (rooms !== undefined && typeof roomId === 'string' && roomId !== '') {
          void notifyFailedGroupOnce({
            workKey, roomId, summary: request.detail,
            postMessage: async (message) => await rooms.postMessage(message),
            ...(log === undefined ? {} : { log: (_level, event, fields) => log(event, fields) })
          })
        }
      }
      // §9.34：兜底收口成功且有稿 → 同样落成稿（ready），不自动发布；写口未接线/标题不成品如实记日志。
      if (status === 'succeeded' && hasBody) {
        const ready = writePostReadyOf({ workKey, title: object, body: postBodyOfStep(bodyText), at: Date.parse(at) })
        log?.('post-generation-fallback-ready', { order: workKey, result: ready })
        if (ready === 'ready') {
          const latestPayloadForPush = (latestItem?.payload ?? basePayload) as Record<string, unknown>
          void pushReadyPhoneOf({
            workKey,
            notification: { kind: 'post', title: object, body: postBodyOfStep(bodyText) },
            ...(submitNotification === undefined ? {} : { push: submitNotification }),
            latestPayload: latestPayloadForPush,
            ...(log === undefined ? {} : {
              log: (_level, event, fields) => log(event, fields)
            })
          }).then((readyPush) => {
            if (readyPush === undefined) return
            appendMergedVersion(workLog, {
              workKey,
              revision: 1,
              actorKey: SNAKE_ACTOR_KEY,
              eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
              streamLine: false,
              status: unifiedWriteStatusOf(status),
              occurredAt: at,
              recordedAt: at,
              titleKey,
              titleParams: { object },
              detailRef: {
                groupName: request.roomName,
                fallback: true,
                reportedBy: 'chief',
                ...(roomId === undefined ? {} : { roomId })
              }
            } as never, (latest) => {
              const base = (latest ?? writtenPayload ?? basePayload) as Record<string, unknown>
              if (base.readyPush !== undefined) return base
              return { ...base, readyPush }
            }, {
              fallbackRevision: 2,
              ...(log === undefined ? {} : { log: (event, fields) => log(event, fields) })
            })
          }).catch((error) => {
            log?.('post-ready-push-record-failed', {
              order: workKey,
              message: error instanceof Error ? error.message : String(error)
            })
          })
        }
      }
      // 有正文才推（推送就是把成品发出去）；没有正文只收口、不假装有稿。
      if (pushConfigured) {
        // 形状只认一处（2026-12-14 真机：这里曾自己拼 titleParams，推出去成了「帖子生成结果 · 关于〈…〉的帖子」）。
        void Promise.resolve(submitNotification!(postGenerationNotificationOfPost({ at, title: '', body: request.detail }))).catch(() => undefined)
      }
      log?.('post-generation-fallback-recorded', { order: workKey, status, reportedStatus: request.status, bodySource, pushed: pushConfigured })
      return { ok: true, order: workKey, duplicate: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, reason: `append-failed:${message}` }
    }
  }
}
