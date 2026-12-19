/**
 * 手动触发丑牛播报的回执形状（用户 2026-12-04）：**读回来的每个字段都要过形**。
 *
 * 认不出（平台错误信封、缺 `state`、通道名不是字符串）一律当 `failed`——
 * 一次「说不清」的读回不许被当成「已经发成功」，那会让读者以为手机收到了。
 */
export type CalendarPushUpcomingView =
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'sent'; channels: readonly string[] }>
  | Readonly<{ state: 'failed'; reasonCode?: string }>

export function sanitizePushUpcoming(value: unknown): CalendarPushUpcomingView {
  const raw = (value ?? {}) as { state?: unknown; channels?: unknown; reasonCode?: unknown }
  if (raw.state === 'empty') return { state: 'empty' }
  if (raw.state === 'sent') {
    const channels = Array.isArray(raw.channels)
      ? raw.channels.filter((name): name is string => typeof name === 'string' && name.trim() !== '')
      : []
    return { state: 'sent', channels }
  }
  return {
    state: 'failed',
    ...(typeof raw.reasonCode === 'string' && raw.reasonCode.trim() !== ''
      ? { reasonCode: raw.reasonCode } : {})
  }
}
