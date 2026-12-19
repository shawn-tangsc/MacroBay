/** 信号唤起的兜底去重窗；窗口时长、原因码与账本行形状由能力注入。 */
export type SignalWakeCooldownPolicy = Readonly<{
  windowMs: number
  reasonCode: string
}>

export type SignalWakeLedgerRow = Readonly<{
  triggerKey: string
  decision: string
  createdAt: string
}>

export function decideSignalWake(
  input: Readonly<{
    triggerKey: string
    now: string
    rows: readonly SignalWakeLedgerRow[]
  }>,
  policy: SignalWakeCooldownPolicy
): Readonly<{ wake: true }> | Readonly<{ wake: false; reasonCode: string; lastWakeAt: string }> {
  const nowMs = Date.parse(input.now)
  let last: string | undefined
  for (const row of input.rows) {
    if (row.triggerKey !== input.triggerKey || row.decision !== 'queued') continue
    if (last === undefined || Date.parse(row.createdAt) > Date.parse(last)) last = row.createdAt
  }
  if (last === undefined) return { wake: true }
  if (!Number.isFinite(nowMs) || !Number.isFinite(Date.parse(last))) return { wake: true }
  if (nowMs - Date.parse(last) < policy.windowMs) {
    return { wake: false, reasonCode: policy.reasonCode, lastWakeAt: last }
  }
  return { wake: true }
}
