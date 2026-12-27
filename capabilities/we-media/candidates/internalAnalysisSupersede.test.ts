import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { claimNextPendingGate } from '../store/candidateGate'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { submitInternalCandidate } from './internalCandidateWrite'
import { handleDecidePostCandidate } from './toolHandlers'

const NOW = 130_000_000_000
const HIGH = { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 } as const
const MID = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 } as const
const LOW = { audience: 1, hook: 1, wallet: 1, timing: 1, source: 1, writable: 1 } as const

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function claim(database: DatabaseSync, id: string, sessionId: string): void {
  // 走真实领取函数（CAS 占用 + attempts+1），不再用裸 SQL 模拟占用。
  const claimed = claimNextPendingGate(database, sessionId, NOW)
  expect(claimed?.id).toBe(id)
}

function submit(sourceRef: string, text: string): string {
  const result = submitInternalCandidate({
    pool: 'view', text, sourceRef, sourceLabel: '辰龙 · 宏观研究所',
    providerId: 'zodiac-dragon', providerLabel: '辰龙 · 宏观研究所',
    sourcePublishedAt: NOW - 60_000, eventAt: NOW - 60_000
  })
  if (!result.ok) throw new Error('detail' in result ? result.detail : result.reason)
  return result.candidate.id
}

async function accept(
  database: DatabaseSync,
  id: string,
  score: Record<string, number>,
  supersedesId?: string
): Promise<unknown> {
  const session = `sess-${id}`
  claim(database, id, session)
  return handleDecidePostCandidate({
    candidateId: id, gateSessionId: session, outcome: 'accept', canWrite: 'writable',
    validityKind: 'none', score, reason: '可写',
    ...(supersedesId === undefined ? {} : { supersedesId })
  })
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('§9.45 同分析师同题材 supersede（真实写口/初读/30 条准入）', () => {
  it('新观点被 30 条上限丢弃时旧观点仍在池；新观点入池后才替换旧、且不挤出别人', async () => {
    const { database } = seeded()
    const fillerIds: string[] = []
    for (let index = 0; index < 29; index += 1) {
      const id = submit(`analysis-run:mi-ar-fill-${String(index)}`, `辰龙填充观点 ${String(index)}`)
      fillerIds.push(id)
      expect(await accept(database, id, HIGH)).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    }
    const oldId = submit('analysis-run:mi-ar-dragon-old', '辰龙旧观点：实际利率高位，管到下次 FOMC。')
    expect(await accept(database, oldId, LOW)).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, oldId)).toMatchObject({ status: 'pooled', superseded_by_candidate_id: null })

    const droppedId = submit('analysis-run:mi-ar-dragon-new-dropped', '辰龙弱新观点：同题材但分数低。')
    expect(await accept(database, droppedId, LOW, oldId)).toEqual({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true })
    expect(rowOf(database, oldId)).toMatchObject({ status: 'pooled', superseded_by_candidate_id: null })
    expect(rowOf(database, droppedId)).toMatchObject({
      status: 'discarded', supersedes_candidate_id: null,
      status_reason: '超出每池 30 条上限，分数未高于末位候选'
    })

    const admittedId = submit('analysis-run:mi-ar-dragon-new-admitted', '辰龙新观点：实际利率回落，收回偏空判断。')
    expect(await accept(database, admittedId, MID, oldId)).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, oldId)).toMatchObject({ status: 'discarded', superseded_by_candidate_id: admittedId })
    expect(rowOf(database, admittedId)).toMatchObject({ status: 'pooled', supersedes_candidate_id: oldId })
    // 替换旧条不挤出别人：其余 29 条填充观点仍在池，池内仍 30 条。
    for (const id of fillerIds) expect(rowOf(database, id).status).toBe('pooled')
    const pooled = database.prepare("select count(*) as n from we_media_candidate where pool='view' and status='pooled'").get() as { n: number }
    expect(pooled.n).toBe(30)
    const oldDiscard = database.prepare(
      "select outcome, relation, related_candidate_id from we_media_candidate_decision where candidate_id = ? and kind = 'discard' order by id desc limit 1"
    ).get(oldId) as Record<string, unknown>
    expect(oldDiscard).toMatchObject({ outcome: 'superseded', relation: 'superseded-by', related_candidate_id: admittedId })
  })
})
