/**
 * 发帖的**投递 + 记账核心**（2026-12-25 §9.15 从 `publishChannelPostTool` 抽出）。
 *
 * 为什么单独一份：`publish_channel_post`（巳蛇自己调）与生成工作流收口时的自动兜底，必须是
 * **同一个发布口、同一份记账**——同一单只投一次、发送者头只取角色表、四值状态都调 recordHook。
 * 工具只做参数解析与回执映射；工作流只做「稿齐且还没发过就调它」。
 *
 * 边界（全是硬事实，不看内容）：
 * ```
 * ① 空稿形状：第一行标题 + 非空正文，否则 empty-post（不投递、不记账）。
 * ② 同一单只成功投一次：已发布过（wasPostPublishedOf）→ skipped: already-published，不重发不重记。
 *    失败/无通道**不登记**，允许之后重试；失败尝试由 recordHook 保留（发帖库按 attemptNo 去重）。
 * ③ 四值都调 recordHook：sent/unconfirmed 写 published；failed/no-channel 写稿与失败尝试（不标已发）。
 * ④ 发送者头只从角色表取；记录里仍只切第一行标题、其余正文（头不进 payload.post）。
 * ```
 */
import {
  lastPostPublishOutcomeOf, markPostPublishOutcome, markPostPublished, persistedPostPublishedOf,
  postSenderHeadOf, wasPostPublishedOf
} from './channelPostDeliveryOnce'

export type PublishDeliveryState = 'sent' | 'failed' | 'no-channel' | 'unconfirmed'

export type PublishOrderRecord = Readonly<{
  requestKey: string
  /** 从整篇第一行切出来的标题（内部记账用，不让调用方分两个字段）。 */
  title: string
  /** 第一行之后的部分（内部记账用）。 */
  body: string
  status: PublishDeliveryState
  at: number
}>

export type PublishChannelPostResult = Readonly<{
  ok: boolean
  status?: PublishDeliveryState
  at?: number
  code?: 'empty-post' | 'not-configured' | 'handler-error'
  skipped?: 'already-published'
  recordFailed?: string
}>

let ports: Readonly<{
  deliver: (input: Readonly<{ requestKey: string; text: string }>) =>
    Promise<Readonly<{ status: PublishDeliveryState; at: number }>>
  log?: (event: string, fields: Record<string, unknown>) => void
}> | null = null
let recordHook: ((record: PublishOrderRecord) => void) | null = null

export function setPublishChannelPostPorts(next: typeof ports): void { ports = next }

export function setPublishChannelPostRecordHook(next: ((record: PublishOrderRecord) => void) | null): void { recordHook = next }

/** 投递口的唯一实现：所有已启用通道各发一次；四值按「任何一条送到即 sent」聚合。 */
export function createPublishChannelPorts(input: Readonly<{
  channels: { list: () => readonly Readonly<{ id: string; agentId: string; requestedEnabled: boolean }>[] }
  delivery: { deliverToEnabledTargets: (request: Readonly<{
    channelId: string; agentId: string; source: 'agent-notify'; sourceId: string; text: string
  }>) => Promise<readonly Readonly<{ status: string }>[]> }
  log?: (event: string, fields: Record<string, unknown>) => void
}>): NonNullable<typeof ports> {
  return {
    deliver: async ({ requestKey, text }) => {
      const enabled = input.channels.list().filter((channel) => channel.requestedEnabled)
      if (enabled.length === 0) return { status: 'no-channel' as const, at: Date.now() }
      const outcomes: string[] = []
      for (const channel of enabled) {
        const results = await input.delivery.deliverToEnabledTargets({
          channelId: channel.id, agentId: channel.agentId,
          source: 'agent-notify', sourceId: `post:${requestKey}:v1`, text
        })
        for (const result of results) outcomes.push(result.status)
      }
      if (outcomes.includes('delivered')) return { status: 'sent' as const, at: Date.now() }
      if (outcomes.includes('unknown-after-send')) return { status: 'unconfirmed' as const, at: Date.now() }
      if (outcomes.every((status) => status === 'skipped')) return { status: 'no-channel' as const, at: Date.now() }
      return { status: 'failed' as const, at: Date.now() }
    },
    ...(input.log === undefined ? {} : { log: input.log })
  }
}

/**
 * 发布一单：形状校验 → 同单只发一次 → 发送者头 → 投递 → 记账（四值都调 recordHook）。
 * 传整篇（第一行标题、空一行、正文），逐字发出、不拼不拆。
 */
export async function publishChannelPostCore(input: Readonly<{ requestKey: string; text: string }>): Promise<PublishChannelPostResult> {
  const requestKey = input.requestKey.trim()
  const text = input.text.trim()
  // 唯一判据：整篇（第一行标题＋空行＋正文）不能空、不能只有一行标题没有正文。
  const [firstLine = '', ...restLines] = text.split('\n')
  if (text === '' || restLines.join('\n').trim() === '') {
    markPostPublishOutcome(requestKey, { status: 'failed', at: Date.now() })
    return { ok: false, code: 'empty-post' }
  }
  const title = firstLine.trim()
  const body = restLines.join('\n').trim()
  const current = ports
  if (current === null) {
    markPostPublishOutcome(requestKey, { status: 'failed', at: Date.now() })
    return { ok: false, code: 'not-configured' }
  }
  // 同一单只成功投一次：巳蛇显式发布与收口兜底谁先到谁发，后到的见已发布直接跳过（不重发、不重记）。
  if (wasPostPublishedOf(requestKey)) {
    const previous = lastPostPublishOutcomeOf(requestKey)
    return {
      ok: true, status: previous?.status ?? 'sent',
      ...(previous === undefined ? {} : { at: previous.at }),
      skipped: 'already-published'
    }
  }
  // 重启后内存登记清空：持久查询（发帖库/工作记录）命中已发布也直接跳过（§9.21）。
  const persisted = persistedPostPublishedOf(requestKey)
  if (persisted !== undefined) {
    markPostPublished(requestKey)
    return {
      ok: true, status: persisted.status,
      ...(persisted.at === undefined ? {} : { at: persisted.at }),
      skipped: 'already-published'
    }
  }
  /**
   * 发送者头（2026-12-14 用户「这个推送的巳蛇的头呢」）：频道里那条也要 `🐍 巳蛇 · 新闻编辑部`。
   * 头从角色表取（产品启动时注册的 provider），平台不手写；text 已自带同一行头时不叠第二行；
   * **记录里仍只切第一行标题、其余正文**——发送者头不进 payload.post。
   */
  const head = postSenderHeadOf()
  const headLine = head === '' ? '' : head
  const alreadyHeaded = headLine !== '' && text.startsWith(headLine)
  const outgoing = alreadyHeaded || headLine === '' ? text : `${headLine}\n${text}`
  try {
    const outcome = await current.deliver({ requestKey, text: outgoing })
    const ok = outcome.status === 'sent' || outcome.status === 'unconfirmed'
    if (ok) markPostPublished(requestKey)
    // 最近一次四值结局：记录里的 delivery 以它为准（§9.15），通知结果不覆盖。
    markPostPublishOutcome(requestKey, { status: outcome.status, at: outcome.at })
    // 四值都记账：成功写 published；失败/无通道也写稿与失败尝试（不标已发，不假成功）。
    const record: PublishOrderRecord = Object.freeze({ requestKey, title, body, status: outcome.status, at: outcome.at })
    let recordFailed: string | undefined
    try { recordHook?.(record) } catch (error) {
      recordFailed = error instanceof Error ? error.message : String(error)
      current.log?.('publish-channel-post-record-failed', { requestKey, message: recordFailed })
    }
    return {
      ok,
      status: outcome.status,
      at: outcome.at,
      ...(recordFailed === undefined ? {} : { recordFailed })
    }
  } catch (error) {
    current.log?.('publish-channel-post-failed', { requestKey, message: error instanceof Error ? error.message : String(error) })
    markPostPublishOutcome(requestKey, { status: 'failed', at: Date.now() })
    return { ok: false, code: 'handler-error' }
  }
}
