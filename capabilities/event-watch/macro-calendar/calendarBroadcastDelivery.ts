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
 * 没有 `push` 字段（这一档根本没排手机）、以及被拒/让渡/折叠这几类回执。
 * 理由原样带回，供调用点记具名原因——不写「没有播报」。
 *
 * **合并（`merged`）自成一档**（2026-12-15）：同键已由前一次提交处理，这一次既没发也没失败，
 * 返回 `merged: true`，调用点两边都不写。
 */
export type CalendarBroadcastDelivery = Readonly<{
  /** 手机那一跳被通道受理了。 */
  delivered: boolean
  /** 没发到时的具名原因（`channel-rejected` / `push-backoff` / 拒绝码 …）。 */
  reason?: string
  /** 记录上的投递状态词（`sent-accepted` / `failed` / `queued` …），排障用。 */
  state?: string
  /**
   * **平台判同键合并**（2026-12-15）：这条键已经由前一次提交处理过，这一次没有新的手机消息。
   *
   * 它既不是「发到了」（这次不是它发的），也不是「没发出去」（并没有哪一步失败）——
   * 所以调用点既不写 `delivered` 行、也不写 `failed` 行。2026-12-15 之前这里落到
   * `push-not-attempted`，单档 15 分钟窗连中三拍就写出 9 条假失败。
   */
  merged?: boolean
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
  // 合并：同键已由前一次提交处理（普通合并不带投递——旧记录的投递是历史，不是这次的结果）。
  if (receipt.kind === 'merged') return { delivered: false, merged: true, reason: 'dedupe-key-merged' }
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
