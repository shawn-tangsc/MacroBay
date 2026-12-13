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
 * 从「写手那一棒」的原文里取出**帖子本身**（2026-12-13 用户选①：只推帖子本身）。
 *
 * 写手的原文常带工作回执外壳（「已交：青鳞 · 快讯 请审稿…」＋「回执六项：爆点/依据/反证/失效条件/身份」），
 * 手机要的是干净的一篇帖子。这里**只按结构标记切**（【正文】…【回执】），不判内容：
 * ```
 * 有【正文】…【回执】  取中间那段
 * 只有【正文】         取到末尾
 * 没有标记             整条原文当稿子（宁可多，不许丢）
 * ```
 */
export function postBodyOfStep(text: string): string {
  const cleaned = plainPhoneText(text)
  const marker = '【正文】'
  const start = cleaned.indexOf(marker)
  if (start < 0) return cleaned.trim()
  const rest = cleaned.slice(start + marker.length)
  const receiptAt = rest.indexOf('【回执】')
  return (receiptAt >= 0 ? rest.slice(0, receiptAt) : rest).trim()
}

const draftRawOf = (run: GroupTaskRun): string => run.steps[1]?.data ?? run.steps.at(-1)?.data ?? ''
const draftOf = (run: GroupTaskRun): string => postBodyOfStep(draftRawOf(run))

/** 帖子 = 第一行标题 + 其余正文（推送要「上面有标题」，正文里不再重复那一行）。 */
export function splitPostOf(post: string): Readonly<{ title: string; body: string }> {
  const lines = post.split('\n')
  const firstIdx = lines.findIndex((line) => line.trim() !== '')
  if (firstIdx < 0) return { title: '', body: '' }
  const first = lines[firstIdx]!.trim()
  // 第一行像一句话（以句末标点收尾）就不是标题：整条当正文，标题交给调用方回落新闻标题。
  if (/[。！？.!?]$/u.test(first)) return { title: '', body: post.trim() }
  return {
    title: first,
    body: lines.slice(firstIdx + 1).join('\n').trim()
  }
}

/**
 * 审稿结论首句（用户 2026-12-13：推手机要把帖子的结论推出来）。
 * 取最后一棒（审稿人）原文第一句，去掉「结论：」「整单结论：」这类前缀（免得拼成「结论：结论：过」）；
 * 取不到就是空串——调用方写「见软件」，不编结论。
 */
export function reviewConclusionOf(run: GroupTaskRun): string {
  // 审稿是**最后一位成员**那一棒；它没交就用空串（不拿别人的话当结论）。
  const lastMemberName = run.workflow.members.at(-1)?.name ?? ''
  const review = plainPhoneText(run.steps.find((step) => step.actor === lastMemberName)?.data ?? '')
  const firstLine = review.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  const sentence = (firstLine.split('。')[0] ?? '').trim()
  return sentence.replace(/^(整单结论|结论)\s*[：:]\s*/u, '').trim()
}

/** 推送标题：**帖子标题**（切稿后第一行）；抽不到回落新闻原标题（不编标题）。 */
export function postGenerationTitleOf(run: GroupTaskRun, material: PostGenerationMaterial): string {
  const title = splitPostOf(draftOf(run)).title
  return title !== '' ? title : material.title
}

/** 正文参数（i18n 模板的 `{body}` 那一段）：成功给稿子本身，失败给「卡在谁（第几棒）」这句话。 */
export function postGenerationBodyOf(run: GroupTaskRun, input: Readonly<{
  /** 业务终态判据：真出稿才推稿子；否则推卡点。 */
  delivered: boolean
  failureDetail?: string
}> = { delivered: run.ok }): string {
  // ①：只推帖子本身——不再追加「审稿：…」（用户 2026-12-13 定；看细节去应用里看）。
  if (input.delivered) {
    const { body } = splitPostOf(draftOf(run))
    const conclusion = reviewConclusionOf(run)
    const lastMemberName = run.workflow.members.at(-1)?.name ?? ''
    const actor = run.steps.some((step) => step.actor === lastMemberName) ? lastMemberName : ''
    const verdict = `结论：${conclusion === '' ? '见软件' : conclusion}${actor === '' ? '' : `（${actor}）`}`
    return [verdict, body].filter((part) => part !== '').join('\n\n')
  }
  /**
   * 失败只给**一句**卡点（2026-12-13 真机：同一句写了两遍——`卡在 白鳞 · 选题 (第 1 棒) · 卡在 白鳞 · 选题（第 1 棒：没交选题判断）`）。
   * 有业务给的 failureDetail 就只用它（它带「为什么」，如「没交选题判断」）；
   * 没有才用 stuckAt 拼一句。运行时的过程长句（「一直没开口（180 秒 × 3 次…）」）不进手机。
   */
  const business = plainPhoneText(input.failureDetail ?? '')
  if (business !== '') return business
  return run.stuckAt === null ? '' : `卡在 ${run.stuckAt.who}（${run.stuckAt.step}）`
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
    // 标题给帖子标题（不是那串新闻原标题）；抽不到才回落新闻标题。
    titleParams: { title: delivered ? postGenerationTitleOf(run, material) : material.title },
    bodyParams: { body: postGenerationBodyOf(run, { delivered, ...(input.failureDetail === undefined ? {} : { failureDetail: input.failureDetail }) }) },
    actions: [],
    occurredAt: at
  }
}
