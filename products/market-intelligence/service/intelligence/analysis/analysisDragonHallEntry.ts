import type { AnalysisRun, AnalysisSummary } from '../../../contracts/marketAnalysisContracts'
import { zodiacHallWorkIdOf, type ZodiacHallWriter } from '../macro-calendar/zodiacHallIndex'

/**
 * 分析成功之后往殿里写一条（用户 2026-12-09 批的辰龙记录结构）。
 *
 * 三条约定都在这一个函数里：
 * - **只写指针**：`detailTable='mi_analysis_summaries'`、`detailId=摘要主键`，殿里不复制正文；
 * - **重做按既有约定**：`id` 用 `zodiacHallWorkIdOf` 拼（`#attempt` 由它一处加），`retryOf` 指原条；
 * - **台账不许拖垮分析**：writer 本身永不抛（失败只记 `ZODIAC_HALL_WRITE_FAILED`），这里再兜一层，
 *   任何时候都不让写殿的失败改变「结论已落库」这个事实。
 */
export function recordDragonHallEntry(input: Readonly<{
  writer: ZodiacHallWriter | undefined
  run: Readonly<{ id: string; eventGroupId: string; triggerKey: string; triggerEventKey?: string | null; retryOfRunId?: string | null; attempt?: number; queuedAt: string }>
  summary: Readonly<Pick<AnalysisSummary, 'id'>>
}>): void {
  const writer = input.writer
  if (writer === undefined) return
  const attempt = input.run.attempt ?? 1
  const objectKey = input.run.triggerEventKey ?? input.run.eventGroupId
  try {
    writer.record({
      id: zodiacHallWorkIdOf({
        zodiac: 'dragon',
        kind: 'release-interpretation',
        objectKey,
        occurredAt: input.run.queuedAt,
        attempt
      }),
      zodiac: 'dragon',
      kind: 'release-interpretation',
      objectKey,
      // 发布时刻：有事件键时用运行入队时刻（今天拿不到发布时刻就如实记它，不冒充）。
      occurredAt: input.run.queuedAt,
      state: 'done',
      // 重做指原条（首跑没有）。
      ...(attempt > 1 && input.run.retryOfRunId !== null && input.run.retryOfRunId !== undefined
        ? { retryOf: zodiacHallWorkIdOf({ zodiac: 'dragon', kind: 'release-interpretation', objectKey, occurredAt: input.run.queuedAt, attempt: attempt - 1 }) }
        : {}),
      detailTable: 'mi_analysis_summaries',
      detailId: input.summary.id
    }, attempt)
  } catch {
    // writer 已经保证不外抛；这里只防「未来有人改了 writer 契约」把分析拖下水。
  }
}
