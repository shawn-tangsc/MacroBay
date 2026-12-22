import type { MacroIndicatorCardFact } from '@capabilities/event-watch/browser'
import { applyBackupExpectation, type MacroIndicatorBackupExpectationRejection } from '@capabilities/event-watch/browser'
import { backupExpectationIndicatorIdOf } from './macroIndicatorBackupExpectationSources'
import { macroIndicatorCardRowKind } from '@capabilities/event-watch/browser'
import type { MacroCalendarLegacyMetricRow } from './macroCalendarRepository'
import { zeroXRouterCanonicalIdentity } from '@capabilities/event-watch/browser'

/**
 * **借备源预期**的取行与记账（用户 2026-11 拍板，Chief 2026-11-27 落地）。
 *
 * 判据在 `applyBackupExpectation`（纯函数、可单测）；这里只做两件它做不到的事：
 * 1. **取那一行**：按卡片这一期的发布日定位备源观测，不拿「这个 id 最新的一行」——
 *    下一期的行和这一期的实际值配在一起，期次对不上，比对就白做了；
 * 2. **记一条日志**：不借的理由只记在服务层、每次读记一次。**不许放进渲染层**——卡片每次重绘
 *    都会跑，放渲染层会一天刷几千条，真出问题时反而被淹没。
 *
 * 「观测表不存在 / 读失败」都不许把整张卡打掉：这一格只是没有备源预期，按原来的「暂无共识」走。
 */
export type BackupExpectationRejectionLog = (input: Readonly<{
  metricKey: string
  period: string | undefined
  indicatorId: string
  reason: MacroIndicatorBackupExpectationRejection
}>) => void

export function withBackupExpected(input: Readonly<{
  fact: MacroIndicatorCardFact
  /** 按「备源 id + 卡片这一期的发布日」取那一行；取不到返回 `undefined`。 */
  readRow: (indicatorId: string, scheduledDate: string | undefined) => MacroCalendarLegacyMetricRow | undefined
  log?: BackupExpectationRejectionLog
}>): MacroIndicatorCardFact {
  const { fact, readRow } = input
  // 主源已经给了预期：备源只在缺的时候补位，连读都不读。
  if (fact.consensus !== undefined) return fact
  const indicatorId = backupExpectationIndicatorIdOf(fact.metricKey)
  if (indicatorId === undefined) return fact
  const kind = macroIndicatorCardRowKind(fact.metricKey)
  if (kind === undefined) return fact
  const scheduledDate = fact.releasedAt === undefined ? undefined : fact.releasedAt.slice(0, 10)
  let row: MacroCalendarLegacyMetricRow | undefined
  try {
    row = readRow(indicatorId, scheduledDate)
  } catch {
    return fact
  }
  if (row === undefined) return fact
  const actual = row.actualDisplay === undefined ? undefined : parseDisplayNumber(row.actualDisplay)
  const consensus = row.consensusDisplay === undefined ? undefined : parseDisplayNumber(row.consensusDisplay)
  const decision = applyBackupExpectation({
    fact, kind,
    backup: {
      indicatorId,
      period: periodOfLegacy([row]) ?? '',
      observedAt: row.observedAt ?? row.scheduledAt,
      ...(actual === undefined ? {} : { actual }),
      ...(consensus === undefined ? {} : { consensus })
    }
  })
  if (decision.rejected !== undefined) {
    const log = input.log ?? defaultBackupExpectationLog
    log({ metricKey: fact.metricKey, period: fact.period, indicatorId, reason: decision.rejected })
  }
  return decision.fact
}

/** 默认日志：一行、带指标与理由（理由本身是闭集枚举，不拼句子）。 */
function defaultBackupExpectationLog(
  input: Parameters<BackupExpectationRejectionLog>[0]
): void {
  console.warn(`[macro-calendar] 备源预期不借 ${input.metricKey} ${input.period ?? '期次未知'}`
    + ` 备源=${input.indicatorId} 理由=${input.reason}`)
}

/**
 * 旧源那一行的**期次**：按源内码的期次规则从 `scheduledAt` 推（`month` 取统计月）。
 *
 * 从 `macroIndicatorReadService` 搬出来：卡片装配与「借备源预期」都要它，放在其中一侧会
 * 变成两个实现；这里只有一个出处。
 */
export function periodOfLegacy(legacy: readonly MacroCalendarLegacyMetricRow[]): string | undefined {
  for (const row of legacy) {
    const identity = zeroXRouterCanonicalIdentity({
      countryCode: row.countryCode, indicatorId: row.indicatorId, scheduledAt: row.scheduledAt
    })
    if (identity !== undefined) return identity.periodKey
  }
  return undefined
}

/**
 * 来源给的是**显示串**（`3.3%` / `+165K` / `0.3`），转成数字；认不出就不转。
 *
 * 与 `parseSourceNumber` 同一条口径（单位后缀不参与数值），但那个函数住在读服务里，
 * 这里不反向依赖——两边都是「把来源原文里的数取出来」，语义相同、实现一行。
 */
function parseDisplayNumber(display: string): number | undefined {
  const match = /^[+\-−]?\d+(?:\.\d+)?/.exec(display.trim())
  if (match === null) return undefined
  const value = Number(match[0].replace('−', '-'))
  return Number.isFinite(value) ? value : undefined
}
