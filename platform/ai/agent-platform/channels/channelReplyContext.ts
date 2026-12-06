import { guardExternalContent } from './ExternalContentGuard'

/**
 * 手机「回复某条推送」后提问：把「他在回哪一条、那条原文是什么」作为**事实**交给默认角色。
 *
 * 用户 2026-12-06 的口径：转达这件事由 agent 判断——
 * - 问的是那条推送的内容 → 它自己派给对应角色；
 * - 是操作指令（撤掉这类推送、重跑、改设置…）→ 它直接回答，不转交。
 * 所以这里**不换路由**，只往这一轮模型输入里加一段有边界的事实。
 *
 * 两条硬要求：
 * - 被回复的原文是**外部内容**（新闻标题、引文都可能带指令），必须走既有
 *   `guardExternalContent` 的包装，不许裸塞；
 * - 查不到来源时也要说清「查不到」，仍正常作答——解析只决定怎么转述，不决定回不回。
 */
export type ReplyContextLanguage = 'zh-CN' | 'en-US'

export function buildResolvedReplyContext(input: {
  channelId: string
  sourceAgentId: string
  sourceAgentName?: string
  sentAt?: string
  quotedText: string
  language: ReplyContextLanguage
}): string {
  const zh = input.language === 'zh-CN'
  const who = input.sourceAgentName?.trim() || input.sourceAgentId
  const when = input.sentAt?.trim()
  const head = zh
    ? `[回复上下文] 读者是在回复 ${who}（${input.sourceAgentId}）${when === undefined ? '' : `于 ${when} `}发出的那条推送。`
      + ' 如果问的是那条推送的内容，转给该角色回答；如果是操作类指令（例如不再要这类推送、重跑、改设置），直接处理，不必转交。'
    : `[REPLY CONTEXT] The reader is replying to the item sent by ${who} (${input.sourceAgentId})${when === undefined ? '' : ` at ${when}`}.`
      + ' If the question is about that item, hand it to that role; if it is an operational instruction (stop these pushes, re-run, change settings), handle it directly without handing off.'
  const quoted = guardExternalContent(input.quotedText, {
    kind: 'channel',
    chatId: input.channelId,
    userId: input.sourceAgentId,
    userName: who,
    channelType: 'pushed-item'
  }, 'full', { language: input.language })
  return `${head}\n${quoted.guardedText}`
}

export function buildUnresolvedReplyContext(language: ReplyContextLanguage): string {
  return language === 'zh-CN'
    ? '[回复上下文] 读者这条是在回复某条推送，但查不到它来自哪个角色（可能已过期，或不是我们发的）。仍按正常提问回答。'
    : '[REPLY CONTEXT] The reader is replying to an item, but its source role cannot be found (it may have expired, or it was not sent by us). Answer the question normally.'
}
