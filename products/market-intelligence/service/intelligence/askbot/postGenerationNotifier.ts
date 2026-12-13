/**
 * 「生成帖子」结果的**手机推送文案**（2026-12-13，用户要求推手机并标明这是测试）。
 *
 * 规矩：
 * 1. 走通知系统（`submitNotification`），不绕过平台自己发；与真实推送**同一套**入口、批准表、投递与回执；
 * 2. 与真实推送只多一点：「【测试】」标 + `namespace: 'test'`（独立去重命名空间，不占真实通知的键）；
 * 3. 正文是**纯文本**：手机端不渲染 Markdown，`**` `##` `---` 这类标记一律去掉；
 * 4. 文案里不出现内部标识（itemId / requestKey / 短号内部形式）；itemId 只进**去重键**，不上屏；
 * 5. 一次生成只推一条，重跑算新的一次（去重键带本次时刻）。
 *
 * 事件类型 `market-intelligence.post.generated` 由情报模块产品经理按批准表签署（中心 + 手机）。
 */
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import {
  POST_GENERATION_NOTIFICATION_COPY,
  fillPostGenerationCopy
} from '../../../contracts/postGenerationNotificationCopy'
import type { PostGenerationMaterial } from './postGenerationMaterial'

export const POST_GENERATION_EVENT_TYPE_ID = 'market-intelligence.post.generated'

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

const draftOf = (run: GroupTaskRun): string => plainPhoneText(run.steps[1]?.data ?? run.steps[0]?.data ?? '')
const reviewerOf = (run: GroupTaskRun): string => plainPhoneText(run.steps[2]?.data ?? '')

export function postGenerationNotificationOf(input: Readonly<{
  run: GroupTaskRun
  material: PostGenerationMaterial
  /** 本次推送时刻（去重键用）：一次生成一条，重跑算新的一次。 */
  at: string
}>): NotificationSubmitRequest {
  const { run, material, at } = input
  const zh = POST_GENERATION_NOTIFICATION_COPY['zh-CN']
  const en = POST_GENERATION_NOTIFICATION_COPY['en-US']
  const titleVars = { title: material.title }
  const stuckVars = run.stuckAt === null
    ? { who: '未知', step: '未知' }
    : { who: run.stuckAt.who, step: run.stuckAt.step }

  const bodyZh = run.ok
    ? [zh.testNote, draftOf(run), reviewerOf(run) === '' ? '' : `${zh.reviewLabel}${reviewerOf(run)}`].filter((part) => part !== '').join('\n\n')
    : [zh.testNote, fillPostGenerationCopy(zh.stuck, stuckVars), run.detail].filter((part, index, all) => part !== '' && all.indexOf(part) === index).join('\n\n')
  const bodyEn = run.ok
    ? [en.testNote, draftOf(run)].join('\n\n')
    : [en.testNote, fillPostGenerationCopy(en.stuck, stuckVars)].join('\n\n')

  return {
    eventTypeId: POST_GENERATION_EVENT_TYPE_ID,
    producerId: 'market-intelligence',
    // 测试命名空间：同一套去重与投递，但不占真实通知的去重键（用户与 Chief 2026-12-13 定）。
    namespace: 'test',
    // 去重键按批准表的模板 `post-generated:{itemId}:{at}` 逐字给变量：一次生成一条，重跑算新的一次。
    dedupeVars: { builder: 'template', vars: { itemId: material.itemId, at } },
    rendered: {
      'zh-CN': {
        title: `${zh.testBadge}${fillPostGenerationCopy(run.ok ? zh.generatedTitle : zh.failedTitle, titleVars)}`,
        body: bodyZh,
        reason: run.ok ? zh.reasonGenerated : zh.reasonFailed
      },
      'en-US': {
        title: `${en.testBadge}${fillPostGenerationCopy(run.ok ? en.generatedTitle : en.failedTitle, titleVars)}`,
        body: bodyEn,
        reason: run.ok ? en.reasonGenerated : en.reasonFailed
      }
    },
    actions: [],
    occurredAt: at
  }
}
