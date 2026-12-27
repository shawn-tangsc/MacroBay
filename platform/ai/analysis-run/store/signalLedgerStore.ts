import type { DatabaseSync } from 'node:sqlite'

import { withWorkRecordTransaction as withWorkLogTransaction } from '@platform/agent-hall/store/workLogHelpers'
import { signalTriggerRetryPolicy } from '../freeze/reasonCodes'
import { ledgerClaimPreviousOf, type SignalEvidenceAdapter } from './signalLedger'

/**
 * 证据编解码由拥有信号形状的能力注入；平台只认接口，不 import 能力契约。
 */
export type SignalLedgerEvidenceCodec<TEvidence> = Readonly<{
  adapter: SignalEvidenceAdapter
  parse: (decision: 'queued' | 'skipped' | 'recorded', raw: string | null) => TEvidence | null
  json: (decision: string, evidence: TEvidence | null) => string | null
  mostSevereSkipped: (queued: TEvidence) => TEvidence
}>

/** 写点只需账本结论这一处回调；完整写点形状由注入方保持。 */
export type SignalLedgerWorkLogPort = Readonly<{
  triggerDecided: (input: Readonly<{
    ledgerRowId: string
    triggerKey: string
    decision: 'queued' | 'skipped' | 'recorded'
    reasonCode: string
    createdAt: string
    moduleId?: string | null
    analysisRunId?: string | null
    object?: string
    summary?: string
  }>) => boolean
}>

/**
 * 触发账本的四个写入处（W1 的唯一落点）。
 *
 * 为什么从 `marketAnalysisRepository.ts` 搬出来：那个文件贴着 500 行硬线，而账本的「写一行决策」
 * 与「重写一行决策」是自包含的 SQL；十二生肖殿的 W1 也要落在同一处（账本与日志同生共死），
 * 塞回那个文件就只剩删别人注释一条路。
 *
 * 每一处都包一笔事务：账本行与殿的日志行要么都成、要么都不成（设计 §5）。连接已经在事务里时
 * 直接加入，不另开。
 */
/**
 * One rewrite rule for a row that stops being a queued run.
 *
 * The decision picks the shape, so the batch is converted here and never left for the reader to
 * discard. Corrupt bytes become `null` on purpose: keeping them would keep a row that claims a
 * reading it cannot state.
 */
export function restateAsSkipped<TEvidence>(stored: string | null, codec: SignalLedgerEvidenceCodec<TEvidence>): string | null {
  const queued = codec.parse('queued', stored)
  // `parse` returns whichever shape its decision validates; the key check narrows it back for the
  // conversion, because the parser's return type names both shapes.
  if (queued !== null && typeof queued === 'object' && 'signalCount' in queued) {
    return codec.json('skipped', codec.mostSevereSkipped(queued as TEvidence))
  }
  const skipped = codec.parse('skipped', stored)
  return skipped !== null && !(typeof skipped === 'object' && 'signalCount' in skipped)
    ? codec.json('skipped', skipped) : null
}

type Row = Record<string, unknown>

function decisionOf(value: string): 'queued' | 'skipped' | 'recorded' | undefined {
  return value === 'queued' || value === 'skipped' || value === 'recorded' ? value : undefined
}

export function createSignalLedgerWrites<TEvidence>(
  database: DatabaseSync,
  workLog: SignalLedgerWorkLogPort,
  codec: SignalLedgerEvidenceCodec<TEvidence>,
  rewriteRefused: () => Error
) {
  const exists = (table: string, id: string): boolean => Boolean(database.prepare(`select 1 from ${table} where id=?`).get(id))

  /** 重写路径只知道行 id：触发键回读一次，W1 靠它解生肖。 */
  function triggerKeyOf(rowId: string): string | undefined {
    const row = database.prepare('select trigger_key from mi_analysis_trigger_ledger where id=?').get(rowId) as Row | undefined
    return row === undefined ? undefined : String(row.trigger_key)
  }

  return {
    appendTriggerLedger(value: Readonly<{ id: string; eventGroupId: string; triggerKey: string; changeHash: string; decision: string; reasonCode: string; snapshotHash: string | null; analysisRunId: string | null; createdAt: string; evidence?: TEvidence | null }>) {
      return withWorkLogTransaction(database, () => {
        if (!exists('mi_analysis_event_groups', value.eventGroupId)) throw new Error('analysis-event-group-not-found')
        if (value.analysisRunId && !exists('mi_analysis_runs', value.analysisRunId)) throw new Error('analysis-run-not-found')
        // The stored shape follows the decision, and a mismatch is refused here rather than written:
        // a batch stored under `skipped` reads back as null, so the run would show a reason with no
        // reading while claiming nothing was wrong. The contract owns that check, this is the one write
        // path that calls it.
        const evidenceJson = codec.json(value.decision, value.evidence ?? null)
        // `coalesce` on update: the trigger line writes the reading first, then the significance gate
        // may rewrite the same row's decision. That rewrite carries no evidence, and it must not erase
        // the reading the reader is going to be shown.
        database.prepare(`insert into mi_analysis_trigger_ledger (id,schema_version,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,delivered_at,evidence_json) values (?,?,?,?,?,?,?,?,?,?,?,?) on conflict(event_group_id,trigger_key,change_hash) do update set
        decision = excluded.decision, reason_code = excluded.reason_code, snapshot_hash = excluded.snapshot_hash, analysis_run_id = excluded.analysis_run_id,
        evidence_json = coalesce(excluded.evidence_json, mi_analysis_trigger_ledger.evidence_json)`).run(value.id, 1, value.eventGroupId, value.triggerKey, value.changeHash, value.decision, value.reasonCode, value.snapshotHash, value.analysisRunId, value.createdAt, value.createdAt, evidenceJson)
        // The conflict target keeps the first row's id, so a repeated (group, key, change) attempt
        // must answer with the id that is actually stored — the caller flips that row later.
        const stored = database.prepare('select id from mi_analysis_trigger_ledger where event_group_id=? and trigger_key=? and change_hash=?').get(value.eventGroupId, value.triggerKey, value.changeHash) as Row | undefined
        const ledgerRowId = String(stored?.id ?? value.id)
        // W1：日志只抄账本的结论，不重算「该不该触发」。同一结论重复写不追加，改写（queued→skipped）
        // 会多一行——那是一次真实的状态变化。
        const decision = decisionOf(value.decision)
        if (decision !== undefined) {
          const subject = subjectOfEvidence(value.evidence)
          workLog.triggerDecided({
            ledgerRowId, triggerKey: value.triggerKey, decision, reasonCode: value.reasonCode,
            createdAt: value.createdAt, analysisRunId: value.analysisRunId,
            ...(subject.object === undefined ? {} : { object: subject.object }),
            ...(subject.summary === undefined ? {} : { summary: subject.summary })
          })
        }
        return ledgerRowId
      })
    },
    /**
     * Records one signal attempt, or reports that this exact attempt already has a row.
     *
     * The ledger's unique key stops a second *row*, never a second *enqueue*: deciding "may I run
     * this?" after the write is what let two calls queue two runs against one row. This writes with
     * `on conflict do nothing`, so a duplicate leaves every column exactly as it was — including
     * `evidence_json` — and answers with the decision that is already there. The caller's only job
     * then is to return `duplicate` without touching the queue.
     *
     * The calendar line's legitimate re-decision (same content after its coalescing window) does not
     * come through here: that is `appendTriggerLedger`, whose conflict path rewrites the decision.
     */
    appendSignalTrigger(value: Readonly<{
      id: string; eventGroupId: string; triggerKey: string; changeHash: string
      reasonCode: string; evidence: TEvidence | null; createdAt: string
      object?: string | null; summary?: string | null
    }>): Readonly<{ id: string; created: boolean; previous: Readonly<{ decision: string; reasonCode: string; analysisRunId?: string | null; values?: Readonly<Record<string, number>>; severity?: string }> | null }> {
      return withWorkLogTransaction(database, () => {
        const evidenceJson = codec.json('queued', value.evidence)
        const inserted = database.prepare(`insert into mi_analysis_trigger_ledger (id,schema_version,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,delivered_at,evidence_json) values (?,?,?,?,?,?,?,?,?,?,?,?) on conflict(event_group_id,trigger_key,change_hash) do nothing`)
          .run(value.id, 1, value.eventGroupId, value.triggerKey, value.changeHash, 'queued', value.reasonCode, null, null, value.createdAt, value.createdAt, evidenceJson)
        if (Number(inserted.changes) === 1) {
          // W1：这一次真的写了一行账本（不是重复），殿上同步追加。
          // 对象与摘要从信号带上来（新闻就是那条新闻的标题），写点据此写 title_params_json / payload_json。
          const subject = subjectOfEvidence(value.evidence)
          workLog.triggerDecided({
            ledgerRowId: value.id, triggerKey: value.triggerKey, decision: 'queued',
            reasonCode: value.reasonCode, createdAt: value.createdAt,
            ...(subject.object === undefined ? {} : { object: subject.object }),
            ...(subject.summary === undefined ? {} : { summary: subject.summary })
          })
          return { id: value.id, created: true, previous: null }
        }
        const row = database.prepare('select id,decision,reason_code,evidence_json,analysis_run_id from mi_analysis_trigger_ledger where event_group_id=? and trigger_key=? and change_hash=?')
          .get(value.eventGroupId, value.triggerKey, value.changeHash) as Row | undefined
        // Deleted between the insert and this read: a duplicate cannot be reported for a row that is
        // gone, so fail closed with no `previous` and let the caller treat it as not claimed.
        if (!row) return { id: value.id, created: false, previous: null }
        // 上一行的读数一起带回去：「这次是不是数据修订」只在这里比得上（`decideSignalRevision`）。
        return { id: String(row.id), created: false, previous: ledgerClaimPreviousOf(row as never, codec.adapter) }
      })
    },
    /**
     * Re-opens the one attempt whose enqueue failed, and nothing else.
     *
     * The guard lives here, not at the call site: this row may only change when it says the previous
     * attempt never spent anything (`skipped` + `signal-freeze-unavailable`). A queued row, a refused
     * row, or a second retry is refused with an error instead of being silently rewritten — which
     * would be a run that happened in the queue but not in the books.
     *
     * The update is a compare-and-swap on that same pair, so two callers racing the retry cannot both
     * win it, and the evidence must be the queued batch shape: a refused row carries the four-key
     * reading, and leaving it there under `queued` would read back as null.
     */
    rewriteSignalTrigger(rowId: string, value: Readonly<{ decision: 'queued'; reasonCode: string; evidence: TEvidence; deliveredAt: string }>, retryableReasons: readonly string[] = signalTriggerRetryPolicy.reasonCodes): void {
      return withWorkLogTransaction(database, () => {
        if (value.decision !== 'queued') throw rewriteRefused()
        const evidenceJson = codec.json('queued', value.evidence)
        // CAS 也要认**整个**可重试集合：只认一个值时，额度用完／作业失败的行永远抢不到重试
        // （2026-12-02 积压卡死就是这一处与调用方两处判据一起造成的）。集合由调用方给（默认全局策略）。
        const retryable = retryableReasons as readonly string[]
        const placeholders = retryable.map(() => '?').join(', ')
        const rewritten = database.prepare(
          `update mi_analysis_trigger_ledger set decision=?, reason_code=?, evidence_json=?, delivered_at=? where id=? and decision=? and reason_code in (${placeholders})`
        ).run('queued', value.reasonCode, evidenceJson, value.deliveredAt, rowId, signalTriggerRetryPolicy.decision, ...retryable)
        if (Number(rewritten.changes) !== 1) throw rewriteRefused()
        // W1：账本结论从「跳过」改回「排队」也是一次状态变化，殿上追加新 revision。
        const triggerKey = triggerKeyOf(rowId)
        if (triggerKey !== undefined) {
          workLog.triggerDecided({
            ledgerRowId: rowId, triggerKey, decision: 'queued',
            reasonCode: value.reasonCode, createdAt: value.deliveredAt
          })
        }
      })
    },
    /**
     * Rewrites one attempt as skipped, restating its reading in the shape that decision reads.
     *
     * Both places that rewrite a decision are refusals — the significance gate's budget check and the
     * freeze request's enqueue failure — and the row they rewrite is the one the trigger line wrote
     * first, which carries the batch shape `{signalCount, signals}`. Left alone under a `skipped`
     * decision that reading parses to null, so the reader would see the reason for the commonest
     * refusal (out of budget) and no reading at all. The batch's most severe signal becomes the
     * four-key reading; a row that never had one keeps none rather than inventing a number.
     */
    updateTriggerLedgerDecision(rowId: string, decision: string, reasonCode: string) {
      return withWorkLogTransaction(database, () => {
        const row = database.prepare('select evidence_json,created_at from mi_analysis_trigger_ledger where id=?').get(rowId) as Row | undefined
        if (!row) return
        const stored = row.evidence_json as string | null
        const evidenceJson = decision === 'skipped' ? restateAsSkipped(stored, codec) : stored
        database.prepare('update mi_analysis_trigger_ledger set decision=?, reason_code=?, evidence_json=? where id=?').run(decision, reasonCode, evidenceJson, rowId)
        // W1：改写只追加一行；同一个结论重复写由 `triggerDecided` 自己吞掉。
        const narrowed = decisionOf(decision)
        const triggerKey = triggerKeyOf(rowId)
        if (narrowed !== undefined && triggerKey !== undefined) {
          workLog.triggerDecided({
            ledgerRowId: rowId, triggerKey, decision: narrowed, reasonCode,
            createdAt: String(row.created_at)
          })
        }
      })
    }
  }
}

/** 从这一批信号里取「在讲什么」：标题优先，摘要优先；都没有就交给写点回「对象未提供」。 */
function subjectOfEvidence(evidence: unknown): Readonly<{ object?: string; summary?: string }> {
  const signals = (evidence as { signals?: readonly { subjectLabel?: unknown; subjectSummary?: unknown }[] } | null | undefined)?.signals
  if (!Array.isArray(signals) || signals.length === 0) return {}
  const first = signals.find(signal => typeof signal.subjectLabel === 'string' && signal.subjectLabel.trim() !== '') ?? signals[0]!
  const object = typeof first.subjectLabel === 'string' && first.subjectLabel.trim() !== '' ? first.subjectLabel.trim() : undefined
  const summary = typeof first.subjectSummary === 'string' && first.subjectSummary.trim() !== '' ? first.subjectSummary.trim() : undefined
  return { ...(object === undefined ? {} : { object }), ...(summary === undefined ? {} : { summary }) }
}
