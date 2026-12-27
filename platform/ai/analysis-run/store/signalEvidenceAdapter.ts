import type { NormalizedSignalEvidence, SignalEvidenceAdapter } from './signalLedger'

/**
 * 一次决策的读取证据 → 账本读口认的归一形状。
 *
 * 解析（字段闭集、模块闭集、成员上限）由调用方注入：那些是能力/产品的口径，平台不认识。
 * 平台只做形状归一：队列证据带每条信号自己的去重键与读数，跳过证据带成员键，其余按记录处理。
 */
export type ParsedSignalEvidence =
  | Readonly<{
      signalCount: number
      signals: readonly Readonly<{ dedupeKey?: string; severity?: string; values: Readonly<Record<string, number>> }>[]
    }>
  | Readonly<{ dedupeKeys?: readonly string[] }>

export function createSignalEvidenceAdapter(
  parse: (decision: 'queued' | 'skipped' | 'recorded', raw: string | null) => ParsedSignalEvidence | null
): SignalEvidenceAdapter {
  return Object.freeze({
    parse(decision, raw): NormalizedSignalEvidence | null {
      const evidence = parse(decision, raw)
      if (evidence === null) return null
      if ('signalCount' in evidence) {
        return {
          kind: 'queued',
          signals: evidence.signals.map(entry => ({
            ...(typeof entry.dedupeKey === 'string' && entry.dedupeKey.length > 0 ? { dedupeKey: entry.dedupeKey } : {}),
            ...(typeof entry.severity === 'string' && entry.severity !== '' ? { severity: entry.severity } : {}),
            values: entry.values
          }))
        }
      }
      return { kind: 'skipped', ...(evidence.dedupeKeys === undefined ? {} : { dedupeKeys: evidence.dedupeKeys }) }
    }
  })
}
