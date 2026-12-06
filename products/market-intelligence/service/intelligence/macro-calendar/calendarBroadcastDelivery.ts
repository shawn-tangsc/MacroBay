/**
 * **这一跳到底有没有发到手机**（用户 2026-12-06：殿上写着「已发布」，手机没收到）。
 *
 * 通知运行时提交成功（`kind: 'accepted'`）只代表**记录落库**，不代表手机收到：
 * 推送是提交之后单独一跳，结果在 `outcome.delivery.push` 上。2026-12-06 20:00 那次就是
 * 「记录落了、推送 `channel-rejected`」——播报记录行照写，殿上显示已发布，手机空着。
 *
 * 所以播报记录行（殿上那一行）只看这一个判据：**手机那一跳被通道受理了才写**。
 * - `sent-accepted`：通道受理并给了回执；
 * - `sent-unconfirmed`：已经发出去了、只是没拿到回执——这是「不知道」，不是「没到」，
 *   按「发出去过」算（把「拿不到」说成「没有」是红线）。
 *
 * 其余一律算没发到：`failed`（含 `channel-rejected`）、`queued`（退避隔离，这一跳没调用）、
 * 没有 `push` 字段（这一档根本没排手机）、以及被拒/合并/让渡这几类回执。
 * 理由原样带回，供调用点记具名原因——不写「没有播报」。
 */
export type CalendarBroadcastDelivery = Readonly<{
  /** 手机那一跳被通道受理了。 */
  delivered: boolean
  /** 没发到时的具名原因（`channel-rejected` / `push-backoff` / 拒绝码 …）。 */
  reason?: string
  /** 记录上的投递状态词（`sent-accepted` / `failed` / `queued` …），排障用。 */
  state?: string
}>

type SubmitReceipt = Readonly<{
  kind?: string
  reason?: string
  delivery?: Readonly<{ push?: Readonly<{ state?: string; reason?: string }> }>
}>

export function calendarBroadcastDelivery(outcome: unknown): CalendarBroadcastDelivery {
  if (typeof outcome !== 'object' || outcome === null) return { delivered: false, reason: 'no-receipt' }
  const receipt = outcome as SubmitReceipt
  // 被拒 / 让渡 / 折叠：这三种连记录都没落，更没有手机那一跳。
  if (receipt.kind === 'rejected') {
    return { delivered: false, ...(receipt.reason === undefined ? {} : { reason: receipt.reason }) }
  }
  if (receipt.kind === 'delegated') return { delivered: false, reason: 'delegated' }
  if (receipt.kind === 'collapsed') return { delivered: false, reason: 'collapsed' }
  const push = receipt.delivery?.push
  if (push?.state === undefined) return { delivered: false, reason: 'push-not-attempted' }
  if (push.state === 'sent-accepted' || push.state === 'sent-unconfirmed') {
    return { delivered: true, state: push.state }
  }
  return {
    delivered: false,
    state: push.state,
    reason: push.reason ?? (push.state === 'queued' ? 'push-backoff' : push.state)
  }
}
