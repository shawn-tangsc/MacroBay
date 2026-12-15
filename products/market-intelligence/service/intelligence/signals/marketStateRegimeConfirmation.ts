/**
 * 盘中环境通知的**确认拍**判据（Chief 2026-12-12 / 方案 184 §2.2）：一处实现，纯函数。
 *
 * 口径：
 * 1. **变化拍只落 pending、不发**（`first-seen`）；
 * 2. **下一拍仍是同一个新档**才发（`confirmed`）；
 * 3. **回到原档**就删掉、不发（`back-to-original`）；
 * 4. 中间**漏了一拍**（pending 的拍桶不是「正好上一拍」）→ 丢弃，下一拍当新的看（`missed-tick`）；
 * 5. pending **超过 `maxPendingTicks` 拍**仍未确认 → 丢弃并记一行（`expired`），
 *    否则一条陈旧事件可能在几小时后突然发出去；
 * 6. 这一拍判不出（`currentScenario` 缺席）→ 保持不动，既不发也不清。
 *
 * 「只认正好上一拍」与区间突破状态机同一条纪律：重启后桶对不上，宁可当「新事件」再等一拍，
 * 也不拿几小时前的状态冒充上一拍。
 */
export type RegimeConfirmationDecision =
  | Readonly<{ action: 'hold'; reason: 'first-seen' | 'same-tick' | 'waiting' }>
  | Readonly<{ action: 'emit'; reason: 'confirmed' }>
  | Readonly<{ action: 'clear'; reason: 'back-to-original' }>
  | Readonly<{ action: 'drop'; reason: 'expired' | 'missed-tick' }>

export function decideRegimeConfirmation(input: Readonly<{
  /** 还没确认的那个事件：目标档 + 第一次被看到的拍桶。 */
  pending?: Readonly<{ scenario: string; bucket: string }>
  /** 这一拍的判读档；判不出/没读到就是 `undefined`。 */
  currentScenario?: string
  /** 这一拍的桶。 */
  bucket: string
  /** 上一拍的桶（用来判「正好上一拍」）。 */
  previousBucket?: string
  /** 拍长（毫秒）：把「差几拍」算出来。 */
  tickGapMs: number
  /** 最多等几拍。 */
  maxPendingTicks: number
}>): RegimeConfirmationDecision {
  if (input.currentScenario === undefined) return { action: 'hold', reason: 'waiting' }
  const pending = input.pending
  if (pending === undefined) return { action: 'hold', reason: 'first-seen' }
  if (pending.scenario !== input.currentScenario) return { action: 'clear', reason: 'back-to-original' }
  if (pending.bucket === input.bucket) return { action: 'hold', reason: 'same-tick' }
  const elapsedMs = Date.parse(input.bucket) - Date.parse(pending.bucket)
  const ticks = Number.isFinite(elapsedMs) && input.tickGapMs > 0 ? Math.round(elapsedMs / input.tickGapMs) : Number.NaN
  if (Number.isFinite(ticks) && ticks > input.maxPendingTicks) return { action: 'drop', reason: 'expired' }
  // 只认「正好上一拍」：隔了两拍以上就当中间漏了一拍，旧 pending 作废、下一拍重新计。
  if (input.previousBucket !== undefined && pending.bucket !== input.previousBucket) return { action: 'drop', reason: 'missed-tick' }
  return { action: 'emit', reason: 'confirmed' }
}
