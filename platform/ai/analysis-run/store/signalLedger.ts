import type { MarketAnalysisSqlite } from './sqlite'

type Row = Record<string, unknown>

/** 证据的形状（语言无关）：解析由调用方注入，平台只读结构与值。 */
export type NormalizedSignalEvidence =
  | Readonly<{ kind: 'queued'; signals: readonly Readonly<{ dedupeKey?: string; severity?: string; values: Readonly<Record<string, number>> }>[] }>
  | Readonly<{ kind: 'skipped'; dedupeKeys?: readonly string[] }>
  | Readonly<{ kind: 'recorded' }>

export type SignalEvidenceAdapter = Readonly<{
  parse: (decision: 'queued' | 'skipped' | 'recorded', raw: string | null) => NormalizedSignalEvidence | null
}>

/**
 * One ledger row a chip can stand on.
 *
 * `memberKeys` is what makes 「一行 = 一次运行 = 一拍」 readable by every leg in that batch: the row
 * is written under the **main** signal's key only, so the other legs would otherwise never find it
 * and would show 「还没触发」 for a run they were part of. It is optional because rows live 15 days
 * and older ones did not record it — absence means "not recorded", never "no legs".
 */
export type SignalLedgerStateRow = Readonly<{
  changeHash: string
  decision: 'queued' | 'skipped' | 'recorded'
  reasonCode: string
  analysisRunId: string | null
  memberKeys?: readonly string[]
}>

function memberKeysOf(parsed: NormalizedSignalEvidence | null): readonly string[] {
  if (parsed === null) return []
  if (parsed.kind === 'queued') {
    return [...new Set(parsed.signals.flatMap(entry => typeof entry.dedupeKey === 'string' && entry.dedupeKey.length > 0 ? [entry.dedupeKey] : []))]
  }
  if (parsed.kind === 'skipped') return [...new Set(parsed.dedupeKeys ?? [])]
  return []
}

/**
 * One query for a screenful of chips: the latest ledger row per change hash.
 *
 * The chips project by `changeHash`, and the ledger's unique index starts with `event_group_id`, so
 * asking per chip would scan the table once per chip. `idx_mi_analysis_trigger_change_hash` makes
 * the primary branch a lookup. Latest wins and never falls back: a run that was first refused by a
 * limit and then analysed must show the analysis, not the refusal.
 *
 * **Two more branches, both on the evidence already stored there**: a batch is written under one
 * key, so the legs that were not the main one can only be found by the member keys recorded on the
 * row (`$.signals[*].dedupeKey` for a queued run, `$.dedupeKeys` for a refused one). `json_valid`
 * guards the walk: a hand-edited database must not turn a screenful of chips into a query error.
 *
 * 代价：这两条分支是 JSON 扫描，没有索引可用。账本只留 15 天、一次查询是一屏的键，量级可接受；
 * 要更快只能给成员键加索引列，那是一次存储变更（迁移 + 读上一版行的回归），不夹在这一笔里。
 */
export function listLatestSignalLedgerStates(
  sqlite: MarketAnalysisSqlite,
  changeHashes: readonly string[],
  adapter: SignalEvidenceAdapter
): readonly SignalLedgerStateRow[] {
  const hashes = [...new Set(changeHashes.filter(hash => typeof hash === 'string' && hash.length > 0))]
  if (hashes.length === 0) return []
  const placeholders = hashes.map(() => '?').join(',')
  const rows = sqlite.database.prepare(`
    select change_hash, decision, reason_code, analysis_run_id, evidence_json
    from mi_analysis_trigger_ledger
    where change_hash in (${placeholders})
       or (json_valid(evidence_json) and exists (
             select 1 from json_each(mi_analysis_trigger_ledger.evidence_json, '$.signals') entry
             where json_extract(entry.value, '$.dedupeKey') in (${placeholders})))
       or (json_valid(evidence_json) and exists (
             select 1 from json_each(mi_analysis_trigger_ledger.evidence_json, '$.dedupeKeys') member
             where member.value in (${placeholders})))
    order by created_at desc, id desc`).all(...hashes, ...hashes, ...hashes) as Row[]
  const seen = new Set<string>()
  const latest: SignalLedgerStateRow[] = []
  for (const row of rows) {
    const changeHash = String(row.change_hash)
    if (seen.has(changeHash)) continue
    seen.add(changeHash)
    const decision = String(row.decision) as 'queued' | 'skipped' | 'recorded'
    const memberKeys = memberKeysOf(adapter.parse(decision, row.evidence_json as string | null))
    latest.push({
      changeHash,
      decision,
      reasonCode: String(row.reason_code),
      analysisRunId: row.analysis_run_id as string | null,
      ...(memberKeys.length > 0 ? { memberKeys } : {})
    })
  }
  return latest
}

/**
 * 这条腿「上一个**已落地**判读」的唯一来源：账本最近一条 `queued` 的判读行里的 `scenarioIndex`。
 *
 * **不许存进程内存**：重启后同一个判读会被当成「变了」再报一次——一条假通知，而且很难复现。
 * 账本本来就是「哪些判读已经落地」的持久记录：`decision = 'queued'` 才算落地（被额度拒的那次
 * 没落地，下一拍应当还和上一条已落地的比），所以它就是唯一来源，不需要第二张状态表。
 *
 * 代价和成员键那两条分支一样是 JSON 扫描；一条腿一天最多几十行，量级可接受。
 */
export function latestQueuedReadingScenarioIndex(
  sqlite: MarketAnalysisSqlite,
  triggerKeys: readonly string[],
  adapter: SignalEvidenceAdapter
): number | undefined {
  const keys = [...new Set(triggerKeys.filter(key => typeof key === 'string' && key.length > 0))]
  if (keys.length === 0) return undefined
  const placeholders = keys.map(() => '?').join(',')
  const rows = sqlite.database.prepare(`
    select evidence_json from mi_analysis_trigger_ledger
    where decision = 'queued' and trigger_key in (${placeholders})
    order by created_at desc, id desc limit 40`).all(...keys) as Row[]
  for (const row of rows) {
    const evidence = adapter.parse('queued', row.evidence_json as string | null)
    if (evidence === null || evidence.kind !== 'queued') continue
    for (const entry of evidence.signals) {
      const value = entry.values.scenarioIndex
      if (typeof value === 'number' && Number.isSafeInteger(value)) return value
    }
  }
  return undefined
}

/**
 * 账本行里那批信号的读数（`queued` 形状），给「这次是不是数据修订」用。
 *
 * 读不出来就不带：「没读到」不等于「值是 0」，后者会让每一条都判成修订（0 → 任意值）。
 */
export function previousValuesOf(
  evidenceJson: unknown,
  adapter: SignalEvidenceAdapter
): Readonly<{ values?: Readonly<Record<string, number>>; severity?: string }> {
  if (typeof evidenceJson !== 'string' || evidenceJson === '') return {}
  const parsed = adapter.parse('queued', evidenceJson)
  if (parsed === null || parsed.kind !== 'queued') return {}
  const first = parsed.signals[0]
  if (first === undefined) return {}
  return {
    values: { ...first.values },
    ...(typeof first.severity === 'string' && first.severity !== '' ? { severity: first.severity } : {})
  }
}

export type LedgerClaimPrevious = Readonly<{
  decision: string
  reasonCode: string
  analysisRunId: string | null
  values?: Readonly<Record<string, number>>
  severity?: string
}>

export function ledgerClaimPreviousOf(
  row: Readonly<{
    decision: unknown
    reason_code: unknown
    analysis_run_id?: unknown
    evidence_json?: unknown
  }>,
  adapter: SignalEvidenceAdapter
): LedgerClaimPrevious {
  const runId = row.analysis_run_id
  return {
    decision: String(row.decision),
    reasonCode: String(row.reason_code),
    analysisRunId: runId === null || runId === undefined ? null : String(runId),
    ...previousValuesOf(row.evidence_json, adapter)
  }
}
