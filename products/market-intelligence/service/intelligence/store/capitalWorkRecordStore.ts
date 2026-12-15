import type { DatabaseSync } from 'node:sqlite'

/**
 * 未羊（资金面 + ETF 净流）的工作记录：**一行 = 一次工作**，append-only，不覆盖。
 *
 * 为什么不塞进殿（`mi_analysis_runs`）：那张是十二生肖共用的薄索引，一行只回答「谁、什么时候、
 * 跑没跑成」；资金面要记的是「两条腿各自的窗口与数据日、覆盖数、缺口是哪一种、这是第几次跑」。
 * 两件事分开存，殿保持薄，本模块加字段不必动共享表。
 *
 * 为什么落在同一个 `market-analysis.sqlite`：`run_id` 要指回殿里那一行，同库才不需要跨库事务；
 * 打开方式仍走平台的 `openSqliteDatabase`，平台层不出现产品概念。
 *
 * 为什么两个数据日各占一列：稳定币是**完整 UTC 日**、ETF 是**美股交易日**，两者不同天是常态
 * （T+1、周末）。合成一个 `data_day` 就会出现「7 日」被读成「7 个交易日」这种错。
 */
export const capitalWorkRecordPolicy = Object.freeze({
  table: 'mi_capital_work_records',
  /** 当前写入的版本。读侧接受 `minimumSupportedVersion..schemaVersion`，只拒未来版本。 */
  schemaVersion: 1,
  /** 读侧最低支持版本：更老的行读不动（字段缺席会被当成「没有」，那比读不出来更危险）。 */
  minimumSupportedVersion: 1
})

export const capitalWorkGapReasons = Object.freeze([
  /** 请求失败/被拒/超时：**不知道有没有**。 */
  'source-unreadable',
  /** 读者自己关了源：**没有**，但不是「空」。 */
  'source-disabled',
  /** 区间里**没有美股交易日**（周末/假期）：**确实没有**。必须由交易日历回答。 */
  'no-sessions',
  /** 那一格还没定稿（ETF 当日未结算 / 稳定币当天未收盘）。 */
  'not-settled',
  /** 窗口天数不够（ETF 只有 2 个交易日凑不出 5 日）。 */
  'not-yet',
  /** 那只资产源端没给。 */
  'asset-missing',
  /** 那一格源端没给。 */
  'value-missing',
  /** 第三个修订不跑（策略性不跑，不是缺数据）。 */
  'revision-cap-reached'
] as const)

export type CapitalWorkGapReason = (typeof capitalWorkGapReasons)[number]
export type CapitalWorkLeg = 'stablecoin' | 'etf-btc' | 'etf-eth'
export type CapitalWorkGap = Readonly<{ leg: CapitalWorkLeg; reason: CapitalWorkGapReason; detail?: string }>

/** 每次工作一行。字段与设计一致：两条腿分开存，缺口存原因不存措辞。 */
export type CapitalWorkRecord = Readonly<{
  runId: string
  profile: 'capital' | 'capital-quiet'
  /** 稳定币：完整 UTC 日。 */
  stablecoinDataDay: string | null
  stablecoinTotalUsd: number | null
  stablecoinChange1dUsd: number | null
  stablecoinChange7dUsd: number | null
  stablecoinChange30dUsd: number | null
  stablecoinChange1dPercent: number | null
  stablecoinChange7dPercent: number | null
  stablecoinChange30dPercent: number | null
  stablecoinTodayTotalUsd: number | null
  stablecoinCoveredDays: number | null
  /** ETF：美股交易日与两条腿。 */
  etfTradingDay: string | null
  etfBtcNetFlowUsd: number | null
  etfEthNetFlowUsd: number | null
  etfWindow3dUsd: number | null
  etfWindow5dUsd: number | null
  etfWindow20dUsd: number | null
  etfCoveredSessions: number | null
  etfRequiredSessions: number | null
  etfSourceId: string | null
  asOf: string
  gaps: readonly CapitalWorkGap[]
  trigger: Readonly<Record<string, unknown>>
  sections: Readonly<Record<string, unknown>>
  previousRunId: string | null
  createdAt: string
}>

type StoredRow = Record<string, unknown>

export function createCapitalWorkRecordStore(database: DatabaseSync) {
  let ensured = false
  const ensure = (): void => {
    if (ensured) return
    // 幂等：只建表，不改既有表、不删表。一次建不成就抛——表是判据的前提。
    database.exec(`CREATE TABLE IF NOT EXISTS ${capitalWorkRecordPolicy.table} (
      run_id TEXT PRIMARY KEY,
      schema_version INTEGER NOT NULL,
      profile TEXT NOT NULL,
      stablecoin_data_day TEXT,
      stablecoin_total_usd REAL,
      stablecoin_change_1d_usd REAL,
      stablecoin_change_7d_usd REAL,
      stablecoin_change_30d_usd REAL,
      stablecoin_change_1d_percent REAL,
      stablecoin_change_7d_percent REAL,
      stablecoin_change_30d_percent REAL,
      stablecoin_today_total_usd REAL,
      stablecoin_covered_days INTEGER,
      etf_trading_day TEXT,
      etf_btc_net_flow_usd REAL,
      etf_eth_net_flow_usd REAL,
      etf_window_3d_usd REAL,
      etf_window_5d_usd REAL,
      etf_window_20d_usd REAL,
      etf_covered_sessions INTEGER,
      etf_required_sessions INTEGER,
      etf_source_id TEXT,
      as_of TEXT NOT NULL,
      gaps_json TEXT NOT NULL,
      trigger_json TEXT NOT NULL,
      sections_json TEXT NOT NULL,
      previous_run_id TEXT,
      created_at TEXT NOT NULL
    )`)
    database.exec(`CREATE INDEX IF NOT EXISTS ${capitalWorkRecordPolicy.table}_day
      ON ${capitalWorkRecordPolicy.table} (stablecoin_data_day, created_at)`)
    ensured = true
  }

  return {
    /** 追加一行。`run_id` 是主键：同一 run 重复写入是装配错误，抛出来而不是悄悄覆盖。 */
    append(record: CapitalWorkRecord): void {
      ensure()
      database.prepare(`INSERT INTO ${capitalWorkRecordPolicy.table} (
        run_id, schema_version, profile, stablecoin_data_day, stablecoin_total_usd,
        stablecoin_change_1d_usd, stablecoin_change_7d_usd, stablecoin_change_30d_usd,
        stablecoin_change_1d_percent, stablecoin_change_7d_percent, stablecoin_change_30d_percent,
        stablecoin_today_total_usd, stablecoin_covered_days,
        etf_trading_day, etf_btc_net_flow_usd, etf_eth_net_flow_usd,
        etf_window_3d_usd, etf_window_5d_usd, etf_window_20d_usd,
        etf_covered_sessions, etf_required_sessions, etf_source_id,
        as_of, gaps_json, trigger_json, sections_json, previous_run_id, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        record.runId, capitalWorkRecordPolicy.schemaVersion, record.profile,
        record.stablecoinDataDay, record.stablecoinTotalUsd,
        record.stablecoinChange1dUsd, record.stablecoinChange7dUsd, record.stablecoinChange30dUsd,
        record.stablecoinChange1dPercent, record.stablecoinChange7dPercent, record.stablecoinChange30dPercent,
        record.stablecoinTodayTotalUsd, record.stablecoinCoveredDays,
        record.etfTradingDay, record.etfBtcNetFlowUsd, record.etfEthNetFlowUsd,
        record.etfWindow3dUsd, record.etfWindow5dUsd, record.etfWindow20dUsd,
        record.etfCoveredSessions, record.etfRequiredSessions, record.etfSourceId,
        record.asOf, JSON.stringify(record.gaps), JSON.stringify(record.trigger),
        JSON.stringify(record.sections), record.previousRunId, record.createdAt
      )
    },

    /** 按 run 读一行；版本不在支持区间（含未来版本）就当读不出来，返回 `undefined`。 */
    read(runId: string): CapitalWorkRecord | undefined {
      ensure()
      const row = database.prepare(`SELECT * FROM ${capitalWorkRecordPolicy.table} WHERE run_id = ?`).get(runId) as StoredRow | undefined
      return row === undefined ? undefined : toRecord(row)
    },

    /**
     * 同一数据日跑过哪几次（旧→新）。`previous_run_id` 是主链，这里按数据日再列一遍——
     * 顺着链能读「第几次是修订」，按日能读「这天一共跑过几次」。
     */
    listByStablecoinDay(stablecoinDataDay: string): readonly CapitalWorkRecord[] {
      ensure()
      const rows = database.prepare(
        `SELECT * FROM ${capitalWorkRecordPolicy.table} WHERE stablecoin_data_day = ? ORDER BY created_at ASC`
      ).all(stablecoinDataDay) as StoredRow[]
      return Object.freeze(rows.map(toRecord).filter((row): row is CapitalWorkRecord => row !== undefined))
    },

    /** 顺着 `previous_run_id` 往回读，最多 `limit` 行（含起点）。 */
    chain(runId: string, limit: number): readonly CapitalWorkRecord[] {
      ensure()
      const out: CapitalWorkRecord[] = []
      let cursor: string | null = runId
      while (cursor !== null && out.length < limit) {
        const record = this.read(cursor)
        if (record === undefined) break
        out.push(record)
        cursor = record.previousRunId
      }
      return Object.freeze(out)
    }
  }
}

/**
 * 行 → 记录。版本区间外的行返回 `undefined`：**「读不动」不许画成「没有这一次工作」**，
 * 调用方据此写缺口，而不是当成空。
 */
function toRecord(row: StoredRow): CapitalWorkRecord | undefined {
  const version = Number(row.schema_version)
  if (!Number.isInteger(version) || version < capitalWorkRecordPolicy.minimumSupportedVersion ||
    version > capitalWorkRecordPolicy.schemaVersion) return undefined
  return Object.freeze({
    runId: String(row.run_id),
    profile: String(row.profile) === 'capital-quiet' ? 'capital-quiet' as const : 'capital' as const,
    stablecoinDataDay: optionalText(row.stablecoin_data_day),
    stablecoinTotalUsd: optionalNumber(row.stablecoin_total_usd),
    stablecoinChange1dUsd: optionalNumber(row.stablecoin_change_1d_usd),
    stablecoinChange7dUsd: optionalNumber(row.stablecoin_change_7d_usd),
    stablecoinChange30dUsd: optionalNumber(row.stablecoin_change_30d_usd),
    stablecoinChange1dPercent: optionalNumber(row.stablecoin_change_1d_percent),
    stablecoinChange7dPercent: optionalNumber(row.stablecoin_change_7d_percent),
    stablecoinChange30dPercent: optionalNumber(row.stablecoin_change_30d_percent),
    stablecoinTodayTotalUsd: optionalNumber(row.stablecoin_today_total_usd),
    stablecoinCoveredDays: optionalNumber(row.stablecoin_covered_days),
    etfTradingDay: optionalText(row.etf_trading_day),
    etfBtcNetFlowUsd: optionalNumber(row.etf_btc_net_flow_usd),
    etfEthNetFlowUsd: optionalNumber(row.etf_eth_net_flow_usd),
    etfWindow3dUsd: optionalNumber(row.etf_window_3d_usd),
    etfWindow5dUsd: optionalNumber(row.etf_window_5d_usd),
    etfWindow20dUsd: optionalNumber(row.etf_window_20d_usd),
    etfCoveredSessions: optionalNumber(row.etf_covered_sessions),
    etfRequiredSessions: optionalNumber(row.etf_required_sessions),
    etfSourceId: optionalText(row.etf_source_id),
    asOf: String(row.as_of),
    gaps: parseJsonArray(row.gaps_json),
    trigger: parseJsonObject(row.trigger_json),
    sections: parseJsonObject(row.sections_json),
    previousRunId: optionalText(row.previous_run_id),
    createdAt: String(row.created_at)
  })
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseJsonArray(value: unknown): readonly CapitalWorkGap[] {
  if (typeof value !== 'string') return Object.freeze([])
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return Object.freeze([])
    return Object.freeze(parsed.flatMap((entry): CapitalWorkGap[] => {
      if (entry === null || typeof entry !== 'object') return []
      const candidate = entry as Record<string, unknown>
      const leg = candidate.leg
      const reason = candidate.reason
      if (typeof leg !== 'string' || typeof reason !== 'string') return []
      if (!capitalWorkGapReasons.includes(reason as CapitalWorkGapReason)) return []
      return [Object.freeze({
        leg: leg as CapitalWorkLeg,
        reason: reason as CapitalWorkGapReason,
        ...(typeof candidate.detail === 'string' ? { detail: candidate.detail } : {})
      })]
    }))
  } catch {
    return Object.freeze([])
  }
}

function parseJsonObject(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== 'string') return Object.freeze({})
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.freeze(parsed as Record<string, unknown>)
      : Object.freeze({})
  } catch {
    return Object.freeze({})
  }
}
