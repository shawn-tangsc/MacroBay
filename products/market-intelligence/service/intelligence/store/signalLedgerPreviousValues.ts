import { parseSignalEvidence } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'

/**
 * 账本行里那批信号的读数（`queued` 形状），给「这次是不是数据修订」用。
 *
 * 从 `marketAnalysisRepository` 抽出来：那份文件贴着 500 行门禁，而这一段只做一件事——
 * 把 `evidence_json` 解成 `values`。**读不出来就不带**：「没读到」不等于「值是 0」，
 * 后者会让每一条都判成修订（0 → 任意值）。
 */
export function previousValuesOf(evidenceJson: unknown): Readonly<{ values?: Readonly<Record<string, number>> }> {
  if (typeof evidenceJson !== 'string' || evidenceJson === '') return {}
  const parsed = parseSignalEvidence('queued', evidenceJson)
  if (parsed === null || !('signals' in parsed)) return {}
  const first = parsed.signals[0]
  return first === undefined ? {} : { values: { ...first.values } }
}

/**
 * 抢行失败时回给调用方的「上一行」：决定/原因码/指向的运行/上一次的读数。
 *
 * 一起搬到这里是为了 `marketAnalysisRepository` 的行数（贴着 500 行门禁）：
 * 这一段是「读一行的字段」而不是查询本身，挪出来不影响谁能读库。
 */
export type LedgerClaimPrevious = Readonly<{
  decision: string
  reasonCode: string
  analysisRunId: string | null
  values?: Readonly<Record<string, number>>
}>

export function ledgerClaimPreviousOf(row: Readonly<{
  decision: unknown
  reason_code: unknown
  analysis_run_id?: unknown
  evidence_json?: unknown
}>): LedgerClaimPrevious {
  const runId = row.analysis_run_id
  return {
    decision: String(row.decision),
    reasonCode: String(row.reason_code),
    analysisRunId: runId === null || runId === undefined ? null : String(runId),
    ...previousValuesOf(row.evidence_json)
  }
}
