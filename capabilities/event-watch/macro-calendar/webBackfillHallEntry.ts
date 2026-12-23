import type { ZodiacHallWriter } from './zodiacHallIndex'

/**
 * **丑牛上网取证在殿上的一行**（用户 2026-12-10：「丑牛的所有动作都记录了吗」）。
 *
 * 以前补共识 / 补时刻 / 补官网只写各自的审计表，殿上一行都没有——读者问「它今天上网补了什么、
 * 补到没补到」答不上来。这里补三类动作的一行：**一次尝试一行**（重试各落一行，殿上能看出「试了 3 次」），
 * `no-means`（没有检索手段）与「这一拍没轮到」**不写**——那不是一次取证，写进去只会把殿刷满。
 *
 * 三条纪律与殿本身一致：
 * - 只存指针（`detailTable` + `detailId`），正文留在审计表里；
 * - `failed` 必须带原因码（殿的约束会挡，这里先给出人读的原因码）；
 * - 写不进去不许拖垮取证：`writer` 自己保证不外抛，这里再兜一层。
 */
export const webBackfillActionKinds = ['consensus', 'release-time', 'official-source'] as const
export type WebBackfillActionKind = typeof webBackfillActionKinds[number]

export type WebBackfillActionOutcome =
  | Readonly<{ state: 'done'; domain?: string }>
  | Readonly<{ state: 'skipped' | 'failed'; reasonCode: 'not-found' | 'no-public-page' | 'source-error' | 'timeout' | 'rejected' }>

export function recordWebBackfillHallEntry(input: Readonly<{
  writer: ZodiacHallWriter | undefined
  action: WebBackfillActionKind
  /** 这一条事件的身份（殿不解析它，按字符串存）。 */
  objectKey: string
  /** 这一次尝试的时刻：**同一次尝试重复补记 → 同一个 id → 殿里只有一行**。 */
  attemptedAt: string
  outcome: WebBackfillActionOutcome
  /** 明细在哪：审计表 + 主键（殿不复制正文）。 */
  detailTable: string
  detailId: string
}>): void {
  const writer = input.writer
  if (writer === undefined) return
  try {
    writer.record({
      id: `ox:web-backfill:${input.action}:${input.objectKey}:${input.attemptedAt}`,
      zodiac: 'ox',
      kind: 'web-backfill',
      objectKey: `${input.action}:${input.objectKey}`,
      occurredAt: input.attemptedAt,
      state: input.outcome.state,
      ...(input.outcome.state !== 'done' ? { reasonCode: input.outcome.reasonCode } : {}),
      detailTable: input.detailTable,
      detailId: input.detailId
    })
  } catch {
    // writer 已保证不外抛；这里只防「有人改了它的契约」把取证拖下水。
  }
}
