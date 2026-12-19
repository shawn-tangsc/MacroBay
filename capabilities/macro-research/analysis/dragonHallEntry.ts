import { hallIndexWorkIdOf, type HallIndexEntry } from '@platform/agent-hall'

/**
 * 分析成功之后往殿里写一条（用户 2026-12-09 批的辰龙记录结构；A2 从产品 analysis 目录迁入）。
 *
 * 三条约定都在这一个函数里：
 * - **只写指针**：`detailTable='mi_analysis_summaries'`、`detailId=摘要主键`，殿里不复制正文；
 * - **重做按既有约定**：`id` 用 `hallIndexWorkIdOf` 拼（`#attempt` 由它一处加），`retryOf` 指原条；
 * - **台账不许拖垮分析**：writer 本身永不抛（失败只记 `ZODIAC_HALL_WRITE_FAILED`），这里再兜一层，
 *   任何时候都不让写殿的失败改变「结论已落库」这个事实。
 *
 * 写入器兼容：产品装配仍持有按旧字段名 `zodiac` 映射的 `ZodiacHallWriter` 适配壳，平台入口给的是
 * `HallIndexWriter`（字段 `actor`）。这里的入参两种写入器都收得起，条目同时带 `actor` 与同值的
 * `zodiac` —— 平台写入器忽略多出的字段，旧适配壳按 `zodiac` 映射回来，两边落出的行与 id 完全一致。
 */
type DragonHallWorkEntry = HallIndexEntry & Readonly<{ zodiac: string }>

type DragonHallWriter = Readonly<{
  record: (entry: DragonHallWorkEntry, attempt?: number) => unknown
}>

export function recordDragonHallEntry(input: Readonly<{
  writer: DragonHallWriter | undefined
  run: Readonly<{ id: string; eventGroupId: string; triggerKey: string; triggerEventKey?: string | null; retryOfRunId?: string | null; attempt?: number; queuedAt: string }>
  summary: Readonly<{ id: string }>
}>): void {
  const writer = input.writer
  if (writer === undefined) return
  const attempt = input.run.attempt ?? 1
  const objectKey = input.run.triggerEventKey ?? input.run.eventGroupId
  const occurredAt = input.run.queuedAt
  const workId = (workAttempt: number): string => hallIndexWorkIdOf({
    actor: 'dragon', kind: 'release-interpretation', objectKey, occurredAt, attempt: workAttempt
  })
  try {
    writer.record({
      id: workId(attempt),
      actor: 'dragon',
      zodiac: 'dragon',
      kind: 'release-interpretation',
      objectKey,
      // 发布时刻：有事件键时用运行入队时刻（今天拿不到发布时刻就如实记它，不冒充）。
      occurredAt,
      state: 'done',
      // 重做指原条（首跑没有）。
      ...(attempt > 1 && input.run.retryOfRunId !== null && input.run.retryOfRunId !== undefined
        ? { retryOf: workId(attempt - 1) }
        : {}),
      detailTable: 'mi_analysis_summaries',
      detailId: input.summary.id
    }, attempt)
  } catch {
    // writer 已经保证不外抛；这里只防「未来有人改了 writer 契约」把分析拖下水。
  }
}
