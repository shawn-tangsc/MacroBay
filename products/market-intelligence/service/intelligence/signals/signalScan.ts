import type { EventGroupType } from '../../../contracts/marketAnalysisContracts'
import type { SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import { moduleSignalEvidencePolicy } from '../../../contracts/moduleSignalEvidence'
import { moduleSignalPolicy } from '../../../contracts/moduleSignal'

/**
 * Turns one tick's derived signals into the runs it should ask for.
 *
 * The scan owns no rule: it reads what the module rules already produced and only decides which
 * entries may be queued and how they are grouped. Two things follow from that, and both are
 * deliberate:
 *
 * - **one batch per module** — the ledger's accounting unit is a run, not a signal, so all of one
 *   module's signals in one tick travel together and count once;
 * - **the board comes from the module**, read from the contract's `moduleBoards` rather than from a
 *   table kept here: a module without a board must fail to compile, not vanish from the scan.
 *
 * Filtered out, never queued: low severity (the chip's business only), unavailable reads (spending
 * a call to be told the reading is missing), and signals another trigger key owns (the calendar
 * line already pays for those). Each of those is a fact about the signal itself and is counted, so
 * a reader asking "why was this not analysed" gets an answer.
 */
export type SignalScanBatch = Readonly<{
  moduleId: SignalWithWindow['signal']['moduleId']
  groupType: EventGroupType
  signals: readonly SignalWithWindow[]
}>

export type SignalScanPlan = Readonly<{
  /** Everything the query returned. */
  scanned: number
  /** Entries that may be queued. */
  eligible: number
  /** Entries filtered out, by why — counts only, no readings. */
  skipped: Readonly<{ low: number; unreadable: number; ownedElsewhere: number }>
  batches: readonly SignalScanBatch[]
}>

export function planSignalScan(entries: readonly SignalWithWindow[]): SignalScanPlan {
  const skipped = { low: 0, unreadable: 0, ownedElsewhere: 0 }
  const byModule = new Map<string, { groupType: EventGroupType; signals: SignalWithWindow[] }>()
  for (const entry of entries) {
    const signal = entry.signal
    // Total by construction: `moduleBoards` is typed against the module closed set, so there is no
    // "not in the table" branch to fall into. A module that does not compile here is a module that
    // was never given a board — which is the only way to be sure none is dropped silently.
    const groupType = moduleSignalPolicy.moduleBoards[signal.moduleId]
    // 顺序：**先问读得到读不到，再问档位高低**。`low + unavailable` 是「没读完」，不是「不够格」；
    // 反过来判会把它记成后者，而两者对读者的意思完全不同：一个是我们还不知道，一个是没什么大事。
    if (signal.readiness !== 'available') {
      skipped.unreadable += 1
      continue
    }
    if (signal.severity === 'low') {
      skipped.low += 1
      continue
    }
    if (signal.triggerOwner !== 'module-signal') {
      skipped.ownedElsewhere += 1
      continue
    }
    const existing = byModule.get(signal.moduleId)
    if (existing) existing.signals.push(entry)
    else byModule.set(signal.moduleId, { groupType, signals: [entry] })
  }
  // **按证据上限切批**（2026-12-02 事故）：账本一条证据最多记 `maximumMemberKeys` 个成员键，
  // 一个模块攒到 96 条时整批会被 `signal-evidence-shape-mismatch` 拒收——一条都不跑、账本一行不写。
  // 切批而不是抬上限：那条上限防的是「一行证据写成一本账」。
  // 切完每批各自一批运行、一行账本；同一批里的新闻仍是同一件事的成员，不丢任何一条。
  const maxMembers = moduleSignalEvidencePolicy.maximumMemberKeys
  const batches = [...byModule.entries()].flatMap(([moduleId, value]) => {
    // **舆情一条一批**（2026-12-02 用户要「每条新闻都出解读」）：一次运行只讲一件事。
    // 合批让一次运行同时讲 24 条新闻，正文只能泛泛而谈；而 24 那条上限防的是「一条证据记成
    // 一本账」，一条新闻一次运行永远碰不到它，所以这里不是放宽上限，是不让它被触发。
    // 其余模块照旧按 `maximumMemberKeys` 切批。
    const batchSize = moduleId === 'news-sentiment' ? 1 : maxMembers
    const chunks: (readonly SignalWithWindow[])[] = []
    for (let index = 0; index < value.signals.length; index += batchSize) {
      chunks.push(Object.freeze(value.signals.slice(index, index + batchSize)))
    }
    return chunks.map(chunk => Object.freeze({
      moduleId: moduleId as SignalWithWindow['signal']['moduleId'],
      groupType: value.groupType,
      signals: chunk
    }))
  })
  return Object.freeze({
    scanned: entries.length,
    eligible: batches.reduce((total, batch) => total + batch.signals.length, 0),
    skipped: Object.freeze(skipped),
    batches: Object.freeze(batches)
  })
}
