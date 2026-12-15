/**
 * `delivery.push` 上**契约里有、但归一化白名单漏掉**的四个字段（2026-12-11）。
 *
 * 事故：`normalizeDelivery` 只重建 `state/at/reason/messageId`，于是 `channels[]`（里面有
 * `providerMessageId`）每次读盘都被整段丢掉——推送路径明明写了逐通道结果，**活不过一次重启**。
 * 读者在手机上「引用回复」一条推送时按 `(channelId, providerMessageId)` 永远查不到来源，
 * 看起来像「没记录」，其实是「被我们自己删了」。
 *
 * 同一个漏法顺带还丢了 `pushCount`（推送次数清零）、`highestSeverity`（重启后严重度升级会重推一遍）、
 * `lastPushedAt`。这里逐个按契约校验后写回：**认不出的只丢那一项，不整段丢弃**。
 *
 * 从 `notificationStore.ts` 抽出来的原因只有一个：那个文件已经贴着 500 行上限。
 */
import type { NotificationDeliveryState, PushChannelOutcome } from '../contracts/notificationContracts'

/** 校验后返回该写回的字段；一项都认不出时返回空对象（等于老记录没有这些）。 */
export function normalizePushExtra(raw: Record<string, unknown>): Partial<NotificationDeliveryState> {
  const extra: Partial<NotificationDeliveryState> = {}
  const channels = normalizePushChannels(raw.channels)
  if (channels !== undefined) extra.channels = channels
  const pushCount = raw.pushCount
  if (typeof pushCount === 'number' && Number.isFinite(pushCount) && pushCount > 0) {
    extra.pushCount = Math.floor(pushCount)
  }
  // 信号严重度是**另一个闭集**（low/medium/high），与记录的 info/success/warning/critical 不是一套；
  // 用错那套会在编译期就被挡住，这里按契约字段自己的档位校验。
  const highestSeverity = raw.highestSeverity
  if (highestSeverity === 'low' || highestSeverity === 'medium' || highestSeverity === 'high') {
    extra.highestSeverity = highestSeverity
  }
  const lastPushedAt = raw.lastPushedAt
  if (typeof lastPushedAt === 'string' && Number.isFinite(Date.parse(lastPushedAt))) extra.lastPushedAt = lastPushedAt
  return extra
}

/** 逐通道结果：一行一条，认不出的行只丢那一行，不牵连其它通道。 */
function normalizePushChannels(value: unknown): readonly PushChannelOutcome[] | undefined {
  if (!Array.isArray(value)) return undefined
  const outcomes: PushChannelOutcome[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const row = item as Record<string, unknown>
    const channelId = typeof row.channelId === 'string' && row.channelId.length > 0 ? row.channelId : undefined
    const state = row.state
    const at = typeof row.at === 'string' && Number.isFinite(Date.parse(row.at)) ? row.at : undefined
    const validState =
      state === 'queued' || state === 'sent-accepted' || state === 'sent-unconfirmed' || state === 'failed'
    if (channelId === undefined || at === undefined || !validState) continue
    const text = (key: string): string | undefined => {
      const candidate = row[key]
      return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined
    }
    const channelName = text('channelName')
    const reason = text('reason')
    const attemptId = text('attemptId')
    const providerMessageId = text('providerMessageId')
    const renderedText = text('renderedText')
    const sourceAgentId = text('sourceAgentId')
    const kind = row.kind === 'image' || row.kind === 'text' ? row.kind : undefined
    outcomes.push({
      channelId,
      state,
      at,
      ...(channelName === undefined ? {} : { channelName }),
      ...(reason === undefined ? {} : { reason }),
      ...(attemptId === undefined ? {} : { attemptId }),
      ...(providerMessageId === undefined ? {} : { providerMessageId }),
      ...(renderedText === undefined ? {} : { renderedText }),
      ...(sourceAgentId === undefined ? {} : { sourceAgentId }),
      ...(kind === undefined ? {} : { kind })
    })
  }
  return outcomes.length === 0 ? undefined : outcomes
}
