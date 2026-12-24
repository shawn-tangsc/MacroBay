/**
 * 出站到读者已绑定通道的端口（通道方案 §2.2 / §4）。
 *
 * 这一层只做「把运行时解析好的同一份正文交出去」这一件事：
 *   - 不解析文案、不算时刻、不写文件（文案由 runtime 的文案端口解析一次，见 §2.2）；
 *   - 不决定「这条该不该推」（那是提交层的批准 ∩ 订阅，记录上已写成 `delivery.push.state='queued'`）；
 *   - 只判投递层的三条瞬时事实：接入、唯一目标、熔断（熔断的纯策略在 `pushBackoffPolicy.ts`，
 *     窗口内跳过由 runtime 的写入口执行，本端口不被调用）。
 *
 * 失败一律返回原因码、**不抛**：抛出去会打断 runtime 的提交路径，读者连中心那条记录都留不下。
 */
import type {
  ChannelConversationSafeView,
  ChannelDeliveryTargetView,
  ChannelManagementSafeView
} from '../../channels/ChannelManagementContracts'
import { resolveDeliveryTarget } from '../../channels/channelDeliveryTargetResolution'
import type { ChannelDeliveryRequest, ChannelDeliveryResult } from '../../channels/ChannelDeliveryContracts'
import type { NotificationAction, NotificationRecord } from '../contracts/notificationContracts'
import type { NotificationDeliveryContent } from '../runtime/notificationRouting'
import { toPlainChannelText } from './pushTextPlain'

/**
 * 契约 §8 的六个推送原因码，封闭集：端口不许发明第七个（通道方案 §4 映射表）。
 * `push-unavailable` 由 runtime 在端口未装配时写，端口自己只在通道选择为空时兜底用它。
 */
export type ChannelPushReason =
  | 'push-unavailable'
  | 'delivery-no-target-bound'
  | 'delivery-ambiguous-target'
  | 'push-backoff'
  | 'channel-rejected'
  | 'unknown-after-send'

/** 端口的一个目标：名字来自通道投影（读者看得见的那个名字），端口不另编。 */
export type ChannelPushTarget = { channelId: string; channelName: string }

/** 一个目标的投递结果：谁、成没成、为什么。N 个目标 = N 行，互不覆盖。 */
export type ChannelPushAttempt = { channelId: string; channelName: string; result: ChannelPushResult }

/** 出站端口的形状（混入 `DeliveryHooks`）：一次调用扇出到被点名的全部目标，串行、按顺序返回。 */
export type ChannelPushHook = (
  record: NotificationRecord,
  content: NotificationDeliveryContent,
  targets: readonly ChannelPushTarget[]
) => Promise<readonly ChannelPushAttempt[]>

export type ChannelPushResult = {
  ok: boolean
  reason?: ChannelPushReason
  /**
   * 通道侧受理凭据：投递尝试 id。契约 §8 要求 `sent-accepted` 带 `messageId`，
   * 而通道服务不返回上游消息 id——它能给出、也能在投递审计里查到的就是这一串。
   */
  messageId?: string
  /** 上游那条消息的 id：手机「回复某条推送」靠它找回来源角色。 */
  providerMessageId?: string
  /**
   * **真正发出去的那段正文**（2026-12-11）：由这一层拼（`formatPushText`），所以只有它知道
   * 「对方那条消息里到底是什么字」。受理成功时才带；失败不带——没发出去的正文不能当素材。
   */
  text?: string
}

/**
 * 端口对通道侧的依赖面：只读投影 + 一个投递入口，不 import 仓储、不拿数据库。
 * 三个查询都是通道页用的同一份投影，端口不缓存第二份通道状态（通道方案 §2.3）。
 */
export type ChannelPushPortDeps = {
  channels: {
    list(): readonly ChannelManagementSafeView[]
    listDeliveryTargets(): { channels: readonly ChannelDeliveryTargetView[] }
    listConversations(input: { id: string; limit?: number }): readonly ChannelConversationSafeView[]
  /**
   * 这条通道最近一次真实投递（任意来源）。`null` = 一次都没投过——与「未就绪」是两件事，
   * 界面必须分开说（2026-11-10：投递成功、横幅却写「通道未就绪」）。
   */
  lastDelivery?(channelId: string): {
    status: 'delivered' | 'failed' | 'unknown-after-send'
    at: string
    conversationLabel: string | null
  } | null
  }
  deliver(request: ChannelDeliveryRequest): Promise<ChannelDeliveryResult>
  /**
   * 「多于一个外部链接」这件事的出口（契约 §7.5 ⑫）：取第一个照发，但**不许只在脑子里处理**。
   * 两种外链是设计错误，留一行日志，第二次写错的人才查得到。
   */
  diagnostics?: (code: 'multiple-external-actions', detail: { recordId?: string; count: number }) => void
}

/**
 * 手机推送的正文：标题 / 正文 / 「为什么推了」，去空去重；有原文链接时**它单独是最后一块**。
 *
 * **末尾不加编号。** 以前这里是 `#${content.shortId}`，而 `shortId` 取记录 id 前 8 位、记录 id
 * 又以 `notification-` 开头——于是每一条的结尾都是同一个 `#notifica`：既重复又像坏掉的标签，
 * 读者还需要自己猜那是什么。手机上读者要的是「什么事」，不是我们的内部编号（2026-11-06 用户截图）。
 *
 * **原文链接由这里附，不由产品拼进正文**（契约 §7.5 ⑫）：中心那条正文只有两行，
 * URL 塞进去会被截成半截、读者点不到；中心和手机用的是**同一个地址**，正文里没有副本。
 * 与某一段重复时只留一次——同一句话出现两遍在手机上是噪音。
 */
export function formatPushText(content: NotificationDeliveryContent, externalUrl?: string): string {
  const lines: string[] = []
  // `reasonInternal`：生产者说这句只用于校验与留档（例如自动触发的分析结论不需要告诉读者
  // 「你正在等」）。按**声明**跳过，不比对句子内容。
  const parts = content.reasonInternal === true
    ? [content.title, content.body]
    : [content.title, content.body, content.reason]
  for (const line of parts) {
    // 手机通道按纯文本显示；模型正文里的 Markdown 标记在这里转成纯文本（只改版式，不改内容）。
    const trimmed = toPlainChannelText(line).trim()
    if (trimmed.length > 0 && !lines.includes(trimmed)) lines.push(trimmed)
  }
  const url = externalUrl?.trim()
  if (url !== undefined && url.length > 0 && !lines.some((line) => line.includes(url))) lines.push(url)
  return lines.join('\n\n')
}

/**
 * 记录里那一个「看原文」地址（契约 §7.5 ⑫）：**至多一个**。
 *
 * 多于一个时不挑「顺眼的」：取第一个照发，并把多余的数量交给调用点记一行——
 * 静默取第一个，第二个会写错的人永远不会知道自己写错了。
 * `deeplink` 不参与：那是应用内落点，手机上点不动。
 */
export function externalActionUrl(actions: readonly NotificationAction[] | undefined): { url?: string; extra: number } {
  const external = (actions ?? []).filter(
    (action) => action.kind === 'open-external' && typeof action.url === 'string' && action.url.trim().length > 0
  )
  const first = external[0]?.url?.trim()
  return { ...(first === undefined || first.length === 0 ? {} : { url: first }), extra: Math.max(0, external.length - 1) }
}

/**
 * 通道层结果 → 契约 §8 的六个码。映射表照抄通道方案 §4，多一个码都要改文档。
 *
 * `delivered` 只代表「通道接受了」，不是「读者看到了」；`unknown-after-send` 单独成码，
 * 不许写成「没发到手机」——把「拿不到」说成「没有」是红线。
 */
export function mapChannelDeliveryResult(result: ChannelDeliveryResult): ChannelPushResult {
  if (result.status === 'delivered') {
    return {
      ok: true,
      ...(result.attemptId === null ? {} : { messageId: result.attemptId }),
      ...(result.providerMessageId === undefined ? {} : { providerMessageId: result.providerMessageId })
    }
  }
  if (result.status === 'unknown-after-send') return { ok: false, reason: 'unknown-after-send' }
  if (result.status === 'failed') return { ok: false, reason: 'channel-rejected' }
  switch (result.errorCode) {
    case 'delivery-target-disabled':
    case 'delivery-owner-invalid':
    case 'delivery-no-target-bound':
      return { ok: false, reason: 'delivery-no-target-bound' }
    case 'delivery-retry-not-permitted':
      return { ok: false, reason: 'push-backoff' }
    // 剩下的跳过码（未授权、空正文）都属于「通道那一侧拒收」；映射表里没有第二个去处。
    // `pending` / `sending` 是通道内部的进行态，`deliver()` 返回时不会停在这里，按拒绝处理更安全。
    default:
      return { ok: false, reason: 'channel-rejected' }
  }
}

export function createChannelPushPort(deps: ChannelPushPortDeps) {
  /**
   * 扇出：**只发到被点名的目标**（谁可用、谁在退避、谁被跳过由 runtime 判定，端口不重判）。
   *
   * - 串行、按传进来的顺序（N 是个位数；串行让顺序与日志确定，也不并发打多家）；
   * - **单通道异常只记它自己失败**（`channel-rejected`），循环继续——一条坏通道不许拖垮另外两条；
   * - 一条记录一次调用：N 个目标 = N 次尝试，但**仍然只有一条通知记录**（额度按记录算）。
   */
  return async function push(
    record: NotificationRecord,
    content: NotificationDeliveryContent,
    targets: readonly ChannelPushTarget[]
  ): Promise<readonly ChannelPushAttempt[]> {
    const attempts: ChannelPushAttempt[] = []
    const external = externalActionUrl(record.actions)
    if (external.extra > 0) {
      deps.diagnostics?.('multiple-external-actions', { recordId: record.id, count: external.extra + 1 })
    }
    // 正文只拼一次：N 个目标发的是同一份内容（本版不做「按通道差异化」）。
    const text = formatPushText(content, external.url)
    for (const target of targets) {
      attempts.push({ channelId: target.channelId, channelName: target.channelName, result: await sendTo(target) })
    }
    return attempts

    async function sendTo(target: ChannelPushTarget): Promise<ChannelPushResult> {
      try {
        // 目标判定是**唯一实现**（`resolveDeliveryTarget`）：设置页、测试消息和这条推送都读它，
        // 免得两个功能在「一个说已绑定、另一个说没绑定」上各说各话。
        const resolved = resolveDeliveryTarget(deps.channels, target.channelId)
        if (!resolved.ok) {
          return {
            ok: false,
            reason: resolved.reason === 'no-target'
              ? 'delivery-no-target-bound'
              : resolved.reason === 'ambiguous' ? 'delivery-ambiguous-target' : 'channel-rejected'
          }
        }
        const result = await deps.deliver({
          channelId: resolved.channelId,
          agentId: resolved.agentId,
          conversationId: resolved.conversationId,
          source: 'notification',
          // 幂等键 = 记录 id：同一条记录重发不会在通道侧变成两次（通道方案 §2.2）。
          // **不加通道维度**：通道已经是 claim 唯一键的第一列。
          sourceId: record.id,
          // 原文链接是**最后一块**：手机上它是唯一能点的东西，也是中心那个按钮的同一个地址。
          text
        })
        const mapped = mapChannelDeliveryResult(result)
        // 正文只在这一层拼得出来（含原文链接、去空去重），所以由这里交回给记录：
        // 「读者引用某条推送」要的是这段话，不是我们提交时那份 `rendered`（降级时两者不同）。
        return mapped.ok ? { ...mapped, text } : mapped
      } catch {
        // 端口不许把异常抛回提交路径：失败是记录上的证据，不是一条丢掉的记录。
        return { ok: false, reason: 'channel-rejected' }
      }
    }
  }
}

export type ChannelPushPort = ReturnType<typeof createChannelPushPort>
