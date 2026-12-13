/**
 * 「生成帖子」结果的**手机推送**（2026-12-13，用户要求推手机并标明这是测试）。
 *
 * 规矩：
 * 1. 走通知系统（`submitNotification`），与真实推送**同一套**入口、批准表、投递与回执；
 * 2. 与真实推送只有两点不同：`namespace: 'test'`（独立去重命名空间）与标题里的【测试】——
 *    后者由签署人落在 i18n 文案表里（`【测试】帖子生成结果 · {title}`），**代码里没有中文字面量**；
 * 3. 正文是**纯文本**：`**` `##` `---` 这类标记一律去掉；稿子正文照推（稿本身就是内容）；
 * 4. 文案里不出现内部标识（itemId / requestKey / 短号）；`{title}` 只给新闻标题；
 * 5. 一次生成只推一条，重跑算新的一次：去重键按批准表模板 `post-generation:{runAt}` 逐字给变量。
 *
 * 事件 `market-intelligence.post-generation.result` 已由情报模块产品经理签署（`a0e13c57a`，中心 + 手机）。
 */
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../../../contracts/notificationEventKeys'
import type { PostGenerationMaterial } from './postGenerationMaterial'

export const POST_GENERATION_EVENT_TYPE_ID = MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.postGenerationResult

/** 手机端纯文本：去掉 Markdown 标记（标题井号、加粗、分隔线、引用、行内代码）。 */
export function plainPhoneText(text: string): string {
  return text
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, '')
    .replace(/`+/g, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 成功时推**稿子**（第二棒）＋**最后一棒**（审稿）原文：稿子是内容本身，审稿那句让人知道定没定发。
 * 绝不取第一棒（选题判断）——2026-12-13 真机：手机收到的是白鳞那句「我只定标准」。
 */
const draftOf = (run: GroupTaskRun): string => plainPhoneText(run.steps[1]?.data ?? run.steps.at(-1)?.data ?? '')
const reviewerOf = (run: GroupTaskRun): string => plainPhoneText(run.steps.at(-1)?.data ?? '')

/** 正文参数（i18n 模板的 `{body}` 那一段）：成功给稿子本身，失败给「卡在谁（第几棒）」这句话。 */
export function postGenerationBodyOf(run: GroupTaskRun, input: Readonly<{
  /** 业务终态判据：真出稿才推稿子；否则推卡点。 */
  delivered: boolean
  failureDetail?: string
}> = { delivered: run.ok }): string {
  if (input.delivered) {
    const draft = draftOf(run)
    const review = reviewerOf(run)
    return [draft, review === draft ? '' : review].filter((part) => part !== '').join('\n\n')
  }
  const stuck = run.stuckAt === null ? '' : `卡在 ${run.stuckAt.who}（${run.stuckAt.step}）`
  const detail = plainPhoneText(input.failureDetail ?? run.detail)
  return [stuck, detail].filter((part, index, all) => part !== '' && all.indexOf(part) === index).join(' · ')
}

export function postGenerationNotificationOf(input: Readonly<{
  run: GroupTaskRun
  material: PostGenerationMaterial
  /** 本次推送时刻（去重键用）：一次生成一条，重跑算新的一次。 */
  at: string
  /** 业务终态判据（默认按运行时的「每个人都说过一次」）。 */
  delivered?: boolean
  failureDetail?: string
}>): NotificationSubmitRequest {
  const { run, material, at } = input
  const delivered = input.delivered ?? run.ok
  return {
    eventTypeId: POST_GENERATION_EVENT_TYPE_ID,
    producerId: 'market-intelligence',
    // 测试命名空间：同一套去重与投递，但不占真实通知的去重键（用户与 Chief 2026-12-13 定）。
    namespace: 'test',
    // 批准表模板 `post-generation:{runAt}`：变量名逐字对齐，缺一个平台会按 missing-dedupe-key 拒收。
    dedupeVars: { builder: 'template', vars: { runAt: at } },
    // 文案交给平台按事件键渲染（标题里的【测试】与正文首句都在 i18n 表里，代码不写字面量）。
    titleParams: { title: material.title },
    bodyParams: { body: postGenerationBodyOf(run, { delivered, ...(input.failureDetail === undefined ? {} : { failureDetail: input.failureDetail }) }) },
    actions: [],
    occurredAt: at
  }
}
