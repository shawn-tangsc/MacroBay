import { parseSignalEvidence } from '../../../contracts/moduleSignalEvidence'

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
