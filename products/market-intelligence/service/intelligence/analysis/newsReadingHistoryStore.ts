import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { NewsReadingHistoryLookup, NewsReadingHistoryPoint } from './newsReadingBaseline'

/**
 * 「上一期」的历史库读口（用户 2026-12-14 批，Chief 派）：对比基线不能只在当次快照里找同指标的第二期
 * ——快照大多只有一期，30 条成功运行里只有 2 条（都是资金费率）写得出「和上一期比」。
 *
 * 上一期的第一来源是本地历史库，按「来源 + 指标 + 标的」在当前观测时刻**之前**取最近一条：
 * - `funding-rate-history.sqlite` → `funding_rate_history.rate_percent`（8 小时一个结算点）；
 * - `perpetual-positioning.sqlite` → `perpetual_positioning_15m.notional_usd`（15 分钟一档）。
 *
 * 只做这两条的原因写在 {@link NEWS_READING_HISTORY_SERIES} 上；**只读打开、打不开就当没有**
 * （不建库、不写文件、不抛进判读链）。快照同期观测仍由 `newsReadingBaselinesOf` 兜底。
 *
 * 接线（题面那半归另一条线）：`newsReadingBaselinesOf(selected, allFacts, lookup)`。
 */
type SeriesSpec = Readonly<{
  fileName: string
  table: string
  /** 存值的列。 */
  column: string
  /** 观测时刻列（epoch 毫秒整型）。 */
  timeColumn: string
  /** 值单位：必须与现值事实的单位一致才算可比。 */
  unit: string | null
}>

/**
 * 指标 → 历史序列。键是 `来源id\u0000指标`：同名指标来自别的采集器时**不冒充**有历史，
 * 宁可退回快照观测。
 *
 * 为什么没有 cross-asset-market 的 bar：那张表是 BTCUSDT/ETHUSDT/QQQUSDT/USTEC 的 **5 分钟收盘价**，
 * 而新闻题面里的跨资产事实是收益率与点位（`price-return-*`、`dollar-index-level`、`gold-price-usd-oz`），
 * 没有一条是 bar 收盘值本身——硬拿 bar 去减点位就是拿两个不同量纲冒充「上一期」，所以不接。
 */
const NEWS_READING_HISTORY_SERIES: Readonly<Record<string, SeriesSpec>> = Object.freeze({
  'binance-futures-positioning\u0000funding-rate-percent': Object.freeze({
    fileName: 'funding-rate-history.sqlite',
    table: 'funding_rate_history',
    column: 'rate_percent',
    timeColumn: 'funding_time_ms',
    unit: 'percent'
  }),
  'binance-futures-positioning\u0000open-interest-notional-usd': Object.freeze({
    fileName: 'perpetual-positioning.sqlite',
    table: 'perpetual_positioning_15m',
    column: 'notional_usd',
    timeColumn: 'observed_ms',
    unit: 'USD'
  })
})

/** 历史序列的标的列只认这两个（与两张表的 check 约束一致）。 */
function historyAssetOf(subject: string): string | undefined {
  const asset = subject.trim().toLowerCase()
  return asset === 'btc' || asset === 'eth' ? asset : undefined
}

/**
 * 建一个历史库读口。库按第一次查询懒打开（判读不是每轮都用到历史），
 * 打开失败**不缓存失败**：文件后来出现了，下一次查询就能用。
 */
export function createNewsReadingHistoryLookup(input: Readonly<{ dataDir: string }>): NewsReadingHistoryLookup {
  const connections = new Map<string, DatabaseSync>()
  const open = (fileName: string): DatabaseSync | undefined => {
    const cached = connections.get(fileName)
    if (cached !== undefined) return cached
    try {
      const handle = openSqliteDatabase(join(input.dataDir, fileName), { readOnly: true })
      connections.set(fileName, handle)
      return handle
    } catch {
      return undefined
    }
  }
  return (query) => {
    const spec = NEWS_READING_HISTORY_SERIES[`${query.sourceId}\u0000${query.metric}`]
    if (spec === undefined) return undefined
    const asset = historyAssetOf(query.subject)
    if (asset === undefined) return undefined
    const beforeMs = Date.parse(query.before)
    if (!Number.isFinite(beforeMs)) return undefined
    const database = open(spec.fileName)
    if (database === undefined) return undefined
    try {
      const row = database
        .prepare(`select ${spec.column} as value, ${spec.timeColumn} as at from ${spec.table} where asset = ? and ${spec.timeColumn} < ? order by ${spec.timeColumn} desc limit 1`)
        .get(asset, beforeMs) as { value?: unknown; at?: unknown } | undefined
      if (row === undefined) return undefined
      const value = typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : undefined
      const at = typeof row.at === 'number' && Number.isSafeInteger(row.at) ? row.at : undefined
      if (value === undefined || at === undefined) return undefined
      return { value, observedAt: new Date(at).toISOString(), unit: spec.unit } satisfies NewsReadingHistoryPoint
    } catch {
      // 表不存在/库损坏：这一次当「没有上一期」，下一轮再试（不写日志、不拖判读）。
      return undefined
    }
  }
}
