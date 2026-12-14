import type { NotificationRecord } from '../contracts/notificationContracts'

/**
 * 「我们发出去的这条推送，是哪个角色发的」——手机「回复某条推送」时唯一的查找依据。
 *
 * 为什么从投递记录里查、不另建映射表（架构师 2026-12-06 的契约）：
 * `delivery.push.channels[]` 本来就逐条记着这次投递（通道、上游 message id、时刻），
 * 同笔多记一个 `sourceAgentId` 就够了；再建一张表就是同一件事的第二份账本。
 *
 * 查找键是 **(channelId, providerMessageId)**：providerMessageId 是上游那条消息的 id，
 * 与我们的投递尝试 id（`attemptId`）不是一回事——以前把两者混在一个字段里，
 * 「回复关联」就永远查不准。
 *
 * 查不到就是查不到（消息太老已随记录清理、不是我们发的、用户回的是自己的消息），
 * **不猜**、不回落到「这个聊天最后一条推送」——那一定答错。
 */
export type PushSourceHit = Readonly<{
  agentId: string
  /** 这条推送的正文（给目标角色看的引用原文；渲染成包装由调用方做）。 */
  text: string
  /**
   * 标题与正文**分开**再给一份（2026-12-11）：平台拼素材块时要「标题 + 正文」，
   * 只有合并后的 text 就得让调用方去拆，而拆标题是猜。取不到就都不给。
   */
  title?: string
  body?: string
  /** 那条推送发出去的时刻（回复上下文里要写「于 <时刻>」）。 */
  sentAt?: string
  /**
   * 这条推送对应的**源头内容 id**（产品侧叫「素材 id」）。
   *
   * 2026-12-14：以前这个 id 只印在推送正文里一行字，回复那条时只能从文本里认形状；
   * 记录里存了结构化字段就原样带出。**老记录没有这个键就是没有**——不回落到从正文反推。
   */
  sourceItemId?: string
}>

export function findPushSourceAgent(input: {
  records: readonly NotificationRecord[]
  channelId: string
  providerMessageId: string
  language?: 'zh-CN' | 'en-US'
}): PushSourceHit | null {
  const wanted = input.providerMessageId.trim()
  if (wanted.length === 0) return null
  for (const record of input.records) {
    const rows = [...(record.delivery.push?.channels ?? []), ...(record.delivery.pushImage?.channels ?? [])]
    const hit = rows.find((row) => row.channelId === input.channelId && row.providerMessageId === wanted)
    if (hit === undefined) continue
    const agentId = record.sourceAgentId ?? hit.sourceAgentId
    if (agentId === undefined || agentId.trim().length === 0) return null
    const copy = record.rendered?.[input.language ?? 'zh-CN']
      const title = copy?.title?.trim()
      const body = copy?.body?.trim()
    return {
      agentId,
      text: renderedText(record, input.language ?? 'zh-CN'),
      ...(title === undefined || title.length === 0 ? {} : { title }),
      ...(body === undefined || body.length === 0 ? {} : { body }),
      ...(hit.at === undefined ? {} : { sentAt: hit.at }),
      ...(record.sourceItemId === undefined ? {} : { sourceItemId: record.sourceItemId })
    }
  }
  return null
}

/** 这条记录当初发出去的那段字：优先正文，其次标题；两语按读者语言选，缺了用另一份。 */
function renderedText(record: NotificationRecord, language: 'zh-CN' | 'en-US'): string {
  const rendered = record.rendered
  const copy = rendered?.[language] ?? rendered?.[language === 'zh-CN' ? 'en-US' : 'zh-CN']
  if (copy === undefined) return ''
  return [copy.title, copy.body].filter((part) => part.trim().length > 0).join('\n')
}
