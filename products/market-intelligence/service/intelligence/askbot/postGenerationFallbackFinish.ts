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
import { setFallbackFinishPort, type FallbackFinishResult, type FallbackFinishRequest } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationFinishReports'

import { postBodyOfStep } from '../../../contracts/postGenerationPost'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from '../store/workLogStore'

/** 这条业务线的属主（兜底记录仍挂它名下，不换署名）。 */
const SNAKE_ACTOR_KEY = 'zodiac-snake'

/** 兜底补记那句话（可见文案由 i18n 渲染，这里只作 detail 的明确来源）。 */
export const FALLBACK_RECORD_NOTE = '小道童兜底补记（业务侧未上报）'

/** 群名第三段去掉末尾时刻 → 记录的对象（与正常记录同一句式）。 */
export function objectOfRoomNameOf(roomName: string): string {
  const parts = roomName.split('·').map((part) => part.trim())
  const third = parts.length >= 3 ? parts[2]! : roomName.trim()
  const withoutClock = third.replace(/\s+\d{2}:\d{2}:\d{2}$/u, '').trim()
  return `关于〈${withoutClock === '' ? roomName.trim() : withoutClock}〉的帖子`
}

/** 产品启动时注册进平台（记录写入归产品；平台不碰库）。 */
export function wirePostGenerationFallbackFinish(workLog: Pick<WorkLogStore, 'appendWorkLog'>): void {
  setFallbackFinishPort(postGenerationFallbackFinishPortOf(workLog))
}

export function postGenerationFallbackFinishPortOf(
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
): (request: FallbackFinishRequest) => FallbackFinishResult {
  return (request) => {
    const at = new Date(request.at).toISOString()
    const workKey = `postgen:${request.roomName}@${at}`
    const object = objectOfRoomNameOf(request.roomName)
    const titleKey = workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction'))
      ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    try {
      workLog.appendWorkLog({
        workKey,
        revision: 1,
        actorKey: SNAKE_ACTOR_KEY,
        eventKind: 'ai-action',
        status: request.status,
        occurredAt: at,
        recordedAt: at,
        titleKey,
        titleParams: { object },
        // 证据：哪条群、谁代报的（属主仍是巳蛇，这里只记「谁代报」）。
        detailRef: { groupName: request.roomName, fallback: true, reportedBy: 'chief' },
        payload: {
          kind: 'post-generation',
          fallback: { by: 'chief', reason: FALLBACK_RECORD_NOTE },
          // 引用的原文与群里最后一版稿子：逐字（零处理，不清洗、不截断）。
          news: { itemId: '', title: object, body: request.body, publishedAt: '' },
          // 推送与详情读这一份：切稿只走既有那一处（去掉【正文】/【回执】标记，不读就不改）。
          post: { title: object, body: postBodyOfStep(request.body) },
          detail: `${request.detail}｜${FALLBACK_RECORD_NOTE}`
        }
      })
      return { ok: true, order: workKey, duplicate: false }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, reason: `append-failed:${message}` }
    }
  }
}
