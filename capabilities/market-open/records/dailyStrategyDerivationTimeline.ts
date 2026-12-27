/**
 * 酉鸡 08:00 发布冻结的运行时间线（从 dailyStrategyDerivation 抽出的聚焦模块）。
 * 只搬真实入参：run 的 queuedAt/startedAt/completedAt、快照 createdAt、persist 入口 now。
 * 注意 snapshotFrozenAt 与 startedAt 之间没有固定先后（快照可能在 run 认领之后构建），
 * 这里只冻结事实，不校验先后顺序。
 */
import type { RunTimeline } from '../contracts/verdictRecord'

export type DailyStrategyRunIdentity = Readonly<{
  id: string
  triggerKey: string
  queuedAt: string
  startedAt?: string | null
  completedAt?: string | null
}>

export function runTimelineOf(
  run: DailyStrategyRunIdentity,
  snapshot: Readonly<{ createdAt: string }>,
  publishedAt: string
): RunTimeline {
  return {
    schemaVersion: 1,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt ?? null,
    snapshotFrozenAt: snapshot.createdAt,
    validatedAt: publishedAt,
    publishedAt,
    ...(run.completedAt === undefined ? {} : { completedAt: run.completedAt })
  }
}
