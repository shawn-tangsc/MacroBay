import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from '../candidates/candidateToolPorts'
import { submitInternalCandidate } from '../candidates/internalCandidateWrite'
import { setInternalAnalysisSeriesRepository, type InternalAnalysisRunMeta } from '../candidates/internalAnalysisFamily'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const SCORE_HIGH = { money: 3, figure: 3, drama: 3, timing: 3, evidence: 3, audience: 5 }
const SCORE_MID = { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 }

afterEach(() => {
  setCandidateToolPort(undefined)
  setInternalAnalysisSeriesRepository(undefined)
})

function seeded() {
  const db = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(db, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { db, store }
}

function submitPending(store: ReturnType<typeof createPublishBoardStore>, key: string, providerId = 'zodiac-dog', sourceRef = `analysis-run:${key}`, score = SCORE_MID): { id: string; session: string } {
  const submitted = store.submitCandidate({
    pool: 'view', contentKind: 'text', text: `观点 ${key}`, providerKind: 'agent',
    providerId, providerLabel: providerId, sourceKind: 'analysis', sourceRef, sourceLabel: providerId,
    idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const session = `sess-${key}`
  const claimed = store.claimNextPendingGate(session)
  if (claimed?.candidate.id !== submitted.candidate.id) throw new Error('claim failed')
  return { id: submitted.candidate.id, session }
}

function accept(store: ReturnType<typeof createPublishBoardStore>, id: string, session: string, score = SCORE_HIGH) {
  return store.decideCandidate({
    candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
    validityKind: 'duration', validityHours: 12, score, reason: '可写'
  })
}

function rowOf(db: DatabaseSync, id: string): Record<string, unknown> {
  return db.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function decisionsOf(db: DatabaseSync, id: string): Array<Record<string, unknown>> {
  return db.prepare('select * from we_media_candidate_decision where candidate_id = ? order by id asc').all(id) as Array<Record<string, unknown>>
}

describe('§9.56/#119 新候选真实入池后同 family 清理', () => {
  it('戌狗同 provider 旧 pooled/pending_gate 全部 discarded+superseded_by+固定 reason+system 留痕；不同来源不动', () => {
    const { db, store } = seeded()
    const old = submitPending(store, 'dog-old')
    expect(accept(store, old.id, old.session)).toMatchObject({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
    const pendingOld = submitPending(store, 'dog-pending-old')
    const monkeyOld = submitPending(store, 'monkey-old', 'zodiac-monkey', 'news:x')
    expect(accept(store, monkeyOld.id, monkeyOld.session)).toMatchObject({ ok: true, status: 'pooled' })
    const fresh = submitPending(store, 'dog-new')
    expect(accept(store, fresh.id, fresh.session)).toMatchObject({ ok: true, status: 'pooled', poolAdmission: 'admitted' })
    expect(rowOf(db, old.id)).toMatchObject({
      status: 'discarded', superseded_by_candidate_id: fresh.id, status_reason: '同类型只保留最新',
      status_by: 'internal-analysis-family-supersede'
    })
    expect(rowOf(db, pendingOld.id)).toMatchObject({
      status: 'discarded', superseded_by_candidate_id: fresh.id, status_reason: '同类型只保留最新'
    })
    expect(rowOf(db, fresh.id).status).toBe('pooled')
    expect(rowOf(db, monkeyOld.id).status).toBe('pooled')
    const last = decisionsOf(db, old.id).at(-1)!
    expect(last).toMatchObject({
      kind: 'discard', from_status: 'pooled', to_status: 'discarded', outcome: 'superseded',
      reason: '同类型只保留最新', decided_by_kind: 'system', decided_by: 'internal-analysis-family-supersede',
      related_candidate_id: fresh.id, relation: 'superseded-by'
    })
    expect(decisionsOf(db, pendingOld.id).at(-1)).toMatchObject({ from_status: 'pending_gate' })
  })

  it('新候选 reject / failed 或显式 supersedesId 旧已离池时不误清；picked 不被强删', () => {
    const { db, store } = seeded()
    const old = submitPending(store, 'stay-old')
    expect(accept(store, old.id, old.session)).toMatchObject({ ok: true })
    const rejected = submitPending(store, 'rejected-new')
    expect(store.decideCandidate({
      candidateId: rejected.id, sessionId: rejected.session, outcome: 'reject', canWrite: 'unwritable',
      validityKind: 'none', score: SCORE_MID, reason: '不收'
    })).toMatchObject({ ok: true, status: 'rejected' })
    expect(rowOf(db, old.id).status).toBe('pooled')
    const failed = submitPending(store, 'failed-new')
    expect(store.decideCandidate({
      candidateId: failed.id, sessionId: failed.session, outcome: 'failed', reason: '读不到'
    })).toMatchObject({ ok: true, status: 'gate_failed' })
    expect(rowOf(db, old.id).status).toBe('pooled')

    // picked 不被强删：旧卡正在使用，新同 family 入池后旧仍 picked。
    db.prepare('update we_media_candidate set entered_at = ? where id = ?').run(NOW - 60_000, old.id)
    db.prepare("update we_media_candidate set status = 'picked', picked_post_id = null where id = ?").run(old.id)
    const newer = submitPending(store, 'newer-than-picked')
    expect(accept(store, newer.id, newer.session)).toMatchObject({ ok: true, status: 'pooled' })
    expect(rowOf(db, old.id).status).toBe('picked')
    // 释放（rollbackPick）时有更新同 family active → 旧 picked 直接 discarded+superseded_by，不回池。
    expect(store.rollbackPick({ candidateIds: [old.id] })).toBe(1)
    const released = rowOf(db, old.id)
    expect(released).toMatchObject({
      status: 'discarded', superseded_by_candidate_id: newer.id, status_reason: '同类型只保留最新',
      picked_post_id: null
    })
    expect(decisionsOf(db, old.id).at(-1)).toMatchObject({
      kind: 'discard', from_status: 'picked', to_status: 'discarded', outcome: 'superseded',
      related_candidate_id: newer.id, relation: 'superseded-by'
    })
  })

  it('酉鸡/辰龙按 run 元数据分档：酉鸡日档清日档旧、日内档不动；辰龙宏观解读与策略解读各自独立、跨档不互清', () => {
    const { db, store } = seeded()
    const runs: InternalAnalysisRunMeta[] = [
      { id: 'rooster-d1', moduleId: '', triggerKey: 'schedule.daily.open', status: 'succeeded' },
      { id: 'rooster-d2', moduleId: '', triggerKey: 'schedule.daily.open', status: 'succeeded' },
      { id: 'rooster-i1', moduleId: '', triggerKey: 'market-open.intraday-review', status: 'succeeded' },
      { id: 'rooster-i2', moduleId: '', triggerKey: 'market-open.intraday-review', status: 'succeeded' },
      { id: 'dragon-m1', moduleId: 'ust-rates', triggerKey: 'signal.ust-rates.curve-shift', status: 'succeeded' },
      { id: 'dragon-m2', moduleId: 'ust-rates', triggerKey: 'signal.ust-rates.curve-shift', status: 'succeeded' },
      { id: 'dragon-s1', triggerKey: 'event-trade.plan', status: 'succeeded' },
      { id: 'dragon-s2', triggerKey: 'event-trade.plan', status: 'succeeded' }
    ]
    setInternalAnalysisSeriesRepository({ getRun: (id) => runs.find((run) => run.id === id) })
    const rDailyOld = submitPending(store, 'rdo', 'zodiac-rooster', 'analysis-run:rooster-d1')
    expect(accept(store, rDailyOld.id, rDailyOld.session)).toMatchObject({ ok: true, status: 'pooled' })
    const rIntraOld = submitPending(store, 'rio', 'zodiac-rooster', 'analysis-run:rooster-i1')
    expect(accept(store, rIntraOld.id, rIntraOld.session)).toMatchObject({ ok: true, status: 'pooled' })
    const rDailyNew = submitPending(store, 'rdn', 'zodiac-rooster', 'analysis-run:rooster-d2')
    expect(accept(store, rDailyNew.id, rDailyNew.session)).toMatchObject({ ok: true, status: 'pooled' })
    expect(rowOf(db, rDailyOld.id).status).toBe('discarded')
    expect(rowOf(db, rIntraOld.id).status).toBe('pooled')
    const rIntraNew = submitPending(store, 'rin', 'zodiac-rooster', 'analysis-run:rooster-i2')
    expect(accept(store, rIntraNew.id, rIntraNew.session)).toMatchObject({ ok: true, status: 'pooled' })
    expect(rowOf(db, rIntraOld.id).status).toBe('discarded')
    expect(rowOf(db, rDailyNew.id).status).toBe('pooled')

    const dragonMacro = submitPending(store, 'dm1', 'zodiac-dragon', 'analysis-run:dragon-m1')
    expect(accept(store, dragonMacro.id, dragonMacro.session)).toMatchObject({ ok: true, status: 'pooled' })
    const dragonStrategy = submitPending(store, 'ds1', 'zodiac-dragon', 'analysis-run:dragon-s1')
    expect(accept(store, dragonStrategy.id, dragonStrategy.session)).toMatchObject({ ok: true, status: 'pooled' })
    expect(rowOf(db, dragonMacro.id).status).toBe('pooled')
    const dragonMacroNew = submitPending(store, 'dm2', 'zodiac-dragon', 'analysis-run:dragon-m2')
    expect(accept(store, dragonMacroNew.id, dragonMacroNew.session)).toMatchObject({ ok: true, status: 'pooled' })
    expect(rowOf(db, dragonMacro.id).status).toBe('discarded')
    expect(rowOf(db, dragonStrategy.id).status).toBe('pooled')
  })

  it('丑牛 calendar-interpretation 同 eventKey 只留最新、不同 eventKey 并存；戌狗自动打包进池（系列 ref/文本）且重复提交幂等', () => {
    const { db, store } = seeded()
    const oxOld = submitPending(store, 'ox-old', 'zodiac-ox', 'calendar-interpretation:evt-1:gdp:zh-CN')
    expect(accept(store, oxOld.id, oxOld.session)).toMatchObject({ ok: true, status: 'pooled' })
    const oxOtherEvent = submitPending(store, 'ox-other', 'zodiac-ox', 'calendar-interpretation:evt-2:cpi:zh-CN')
    expect(accept(store, oxOtherEvent.id, oxOtherEvent.session)).toMatchObject({ ok: true, status: 'pooled' })
    const oxNew = submitPending(store, 'ox-new', 'zodiac-ox', 'calendar-interpretation:evt-1:cpi:zh-CN')
    expect(accept(store, oxNew.id, oxNew.session)).toMatchObject({ ok: true, status: 'pooled' })
    expect(rowOf(db, oxOld.id)).toMatchObject({ status: 'discarded', superseded_by_candidate_id: oxNew.id })
    expect(rowOf(db, oxOtherEvent.id).status).toBe('pooled')

    // 戌狗自动打包：repo 有两条 24h 内成功分析（不同 module 类型，同一 all family）。
    const runs: InternalAnalysisRunMeta[] = [
      { id: 'dog-a', moduleId: 'open-interest', triggerKey: 'signal.open-interest.oi', status: 'succeeded' },
      { id: 'dog-b', moduleId: 'funding-rate', triggerKey: 'signal.funding-rate.flip', status: 'succeeded' },
      { id: 'dragon-x', moduleId: 'ust-rates', triggerKey: 'signal.ust-rates.curve-shift', status: 'succeeded' }
    ]
    setInternalAnalysisSeriesRepository({
      listRuns: () => runs,
      getRun: (id) => runs.find((run) => run.id === id),
      getSummaryForRun: (runId) => ({
        'dog-a': { createdAt: '2026-12-27T02:00:00.000Z', postCard: { text: '旧观点卡' } },
        'dog-b': { createdAt: '2026-12-27T03:00:00.000Z', postCard: { text: '最新观点卡' } },
        'dragon-x': { createdAt: '2026-12-27T02:30:00.000Z', postCard: { text: '辰龙卡不该并入' } }
      } as Record<string, unknown>)[runId]
    })
    const input = {
      pool: 'view' as const, text: '最新观点卡', sourceRef: 'analysis-run:dog-b', sourceLabel: '戌狗 · 合约赌坊',
      providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊', sourcePublishedAt: Date.parse('2026-12-27T03:00:00.000Z'),
      eventAt: Date.parse('2026-12-27T03:00:00.000Z')
    }
    const packed = submitInternalCandidate(input)
    if (!packed.ok) throw new Error('pack submit failed')
    const detail = store.candidateDetail(packed.candidate.id)!
    expect(detail.sourceRef).toBe('analysis-series:zodiac-dog:all:dog-a:dog-b')
    expect(detail.text).toContain('最新观点卡')
    expect(detail.text).toContain('旧观点卡')
    expect(detail.text).toContain('【同档系列分析 · 最近 24 小时 · 共 2 条 · 署名：戌狗 · 合约赌坊】')
    expect(detail.text).not.toContain('辰龙卡不该并入')
    const again = submitInternalCandidate(input)
    expect(again).toMatchObject({ ok: true, idempotent: true })
    expect(again.ok && again.candidate.id).toBe(packed.candidate.id)
  })
})
