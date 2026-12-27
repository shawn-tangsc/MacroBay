import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'
import type { CandidatePool, CandidateReadContext, CandidateScoreDims } from '../contracts/candidate'
import type { CandidateDecideInput } from '../contracts/candidateWrite'
import type { CandidateJobPort } from '../candidates/candidateJobPorts'
import { runCandidatePoolTrimJob } from '../candidates/candidatePoolTrimJob'
import { CANDIDATE_POOL_CAP, type PoolTrimPlan } from './candidatePoolCap'

const NOW = 50_000_000_000
const SCORE_MID: CandidateScoreDims = { audience: 4, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }
const SCORE_HIGH: CandidateScoreDims = { audience: 5, hook: 3, wallet: 3, timing: 3, source: 3, writable: 3 }
const SCORE_LOW: CandidateScoreDims = { audience: 1, hook: 1, wallet: 1, timing: 1, source: 1, writable: 1 }
const SCORE_ZERO: CandidateScoreDims = { audience: 0, hook: 0, wallet: 0, timing: 0, source: 0, writable: 0 }
const SCORE_65: CandidateScoreDims = { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 }

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  return { database, store, state }
}

function totalOf(dims: CandidateScoreDims): number {
  return Math.round(
    20 * dims.audience / 5 + 20 * dims.hook / 3 + 20 * dims.wallet / 3
    + 25 * dims.timing / 3 + 10 * dims.source / 3 + 5 * dims.writable / 3
  )
}

function insertRow(
  database: DatabaseSync,
  id: string,
  pool: CandidatePool,
  overrides: Readonly<Record<string, unknown>> = {}
): void {
  const dims = (overrides['dims'] as CandidateScoreDims | undefined) ?? SCORE_MID
  const hash = `hash-${id}`
  const row: Record<string, unknown> = {
    id,
    pool,
    content_kind: 'text',
    text: `候选 ${id}`,
    source_kind: 'analysis',
    source_ref: `topic:${id}`,
    source_label: id,
    provider_kind: 'agent',
    provider_id: 'zodiac-monkey',
    provider_label: '申猴',
    entered_at: NOW - 60_000,
    created_at: NOW - 60_000,
    updated_at: NOW - 60_000,
    status: 'pooled',
    can_write: 'writable',
    validity_kind: 'none',
    content_hash: hash,
    score_total: totalOf(dims),
    score_audience: dims.audience,
    score_hook: dims.hook,
    score_wallet: dims.wallet,
    score_timing: dims.timing,
    score_source: dims.source,
    score_writable: dims.writable,
    scored_at: NOW - 60_000,
    score_content_hash: hash,
    score_version: 3,
    score_origin: 'gate',
    ...overrides
  }
  delete row.dims
  const keys = Object.keys(row)
  database.prepare(`insert into we_media_candidate (${keys.join(', ')}) values (${keys.map(() => '?').join(', ')})`)
    .run(...keys.map((key) => row[key] as never))
}

function seedFullPool(
  database: DatabaseSync,
  pool: CandidatePool,
  options: Readonly<{ lowest?: 'low' | 'unscored' }> = {}
): string[] {
  const ids: string[] = []
  for (let index = 0; index < 9; index += 1) {
    const id = `${pool}-ok-${String(index).padStart(2, '0')}`
    insertRow(database, id, pool, { entered_at: NOW - 1_000_000 + index * 1_000 })
    ids.push(id)
  }
  const last = `${pool}-last`
  if (options.lowest === 'unscored') {
    insertRow(database, last, pool, {
      entered_at: NOW - 2_000, score_total: null, score_audience: null, score_hook: null,
      score_wallet: null, score_timing: null, score_source: null, score_writable: null,
      scored_at: null, score_content_hash: null, score_version: null, score_origin: null
    })
  } else {
    insertRow(database, last, pool, { entered_at: NOW - 2_000, dims: SCORE_LOW })
  }
  ids.push(last)
  return ids
}

function pendingCandidate(
  database: DatabaseSync,
  store: ReturnType<typeof createPublishBoardStore>,
  key: string
): { id: string; session: string } {
  const submitted = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `新候选 ${key}`,
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    sourceKind: 'analysis', sourceRef: `topic:${key}`, sourceLabel: key, idempotencyKey: `key-${key}`
  })
  if (!submitted.ok) throw new Error(submitted.detail)
  const id = submitted.candidate.id
  const session = `sess-${key}`
  const claimed = store.claimNextPendingGate(session)
  expect(claimed?.candidate.id).toBe(id)
  return { id, session }
}

function acceptInput(id: string, session: string, dims: CandidateScoreDims): CandidateDecideInput {
  return {
    candidateId: id, sessionId: session, outcome: 'accept', canWrite: 'writable',
    validityKind: 'none', score: dims, reason: '可写'
  }
}

function decisionsOf(database: DatabaseSync, id: string): Array<Record<string, unknown>> {
  return database.prepare('select * from we_media_candidate_decision where candidate_id = ? order by decided_at asc, id asc')
    .all(id) as Array<Record<string, unknown>>
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

describe('§9.20 两池各 10 条准入/挤出/丢弃', () => {
  it('容量常量为 10：恰好 10 条不算超上限，11 条才算', () => {
    const { database, store } = seeded()
    expect(CANDIDATE_POOL_CAP).toBe(10)
    seedFullPool(database, 'material')
    expect(store.hasPoolOverCap()).toBe(false)
    insertRow(database, 'material-over-10', 'material', { entered_at: NOW - 1_000 })
    expect(store.hasPoolOverCap()).toBe(true)
  })

  it('未满：accept 入池 admitted；素材/观点各自独立计数', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    // 观点池空：素材满不影响观点池准入（把观点池单独建立一条 pending）。
    const submitted = store.submitCandidate({
      pool: 'view', contentKind: 'text', text: '观点候选', providerKind: 'agent',
      providerId: 'zodiac-monkey', providerLabel: '申猴', sourceKind: 'analysis',
      sourceRef: 'topic:view-ok', sourceLabel: 'view-ok', idempotencyKey: 'key-view-ok'
    })
    if (!submitted.ok) throw new Error(submitted.detail)
    const session = 'sess-view-ok'
    const claimed = store.claimNextPendingGate(session)
    expect(claimed?.candidate.id).toBe(submitted.candidate.id)
    const targetId = claimed!.candidate.id
    const result = store.decideCandidate(acceptInput(targetId, session, SCORE_MID))
    expect(result).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, targetId).status).toBe('pooled')
  })

  it('满 10 且新分严格高于末位待选：新进、末位 discarded + decision(pool-cap-evicted) 指向新候选', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const { id, session } = pendingCandidate(database, store, 'high')
    const result = store.decideCandidate(acceptInput(id, session, SCORE_HIGH))
    expect(result).toEqual({ ok: true, status: 'pooled', poolAdmission: 'evicted', firstGateDecision: true })
    expect(rowOf(database, id).status).toBe('pooled')
    expect(rowOf(database, 'material-last')).toMatchObject({
      status: 'discarded',
      status_reason: '超出每池 10 条上限，被更高分新候选挤出',
      status_by: 'candidate-pool-cap'
    })
    const evicted = decisionsOf(database, 'material-last').at(-1)
    expect(evicted).toMatchObject({
      kind: 'discard', from_status: 'pooled', to_status: 'discarded',
      outcome: 'pool-cap-evicted', decided_by_kind: 'system', decided_by: 'candidate-pool-cap',
      related_candidate_id: id
    })
    expect((database.prepare("select count(*) as n from we_media_candidate c where c.pool='material'").get() as { n: number }).n).toBe(11)
    expect(store.candidateBoard().pools.material.items).toHaveLength(10)
  })

  it('满 10 低分或同分：新候选直接 discarded，gate 仍留 accept、另记 pool-cap-dropped', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const { id, session } = pendingCandidate(database, store, 'same')
    const result = store.decideCandidate(acceptInput(id, session, SCORE_LOW))
    expect(result).toEqual({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({
      status: 'discarded',
      status_reason: '超出每池 10 条上限，分数未高于末位候选'
    })
    const decisions = decisionsOf(database, id).filter((entry) => entry.kind !== 'submit')
    expect(decisions.map((entry) => [entry.kind, entry.to_status, entry.outcome])).toEqual([
      ['gate', 'discarded', 'accept'],
      ['discard', 'discarded', 'pool-cap-dropped']
    ])
    expect(decisions[0]).toMatchObject({ kind: 'gate', outcome: 'accept', score_total: 31 })
    expect(decisions[1]).toMatchObject({
      from_status: 'pending_gate', decided_by_kind: 'system', decided_by: 'candidate-pool-cap',
      reason: '超出每池 10 条上限，分数未高于末位候选'
    })
    expect(rowOf(database, 'material-last').status).toBe('pooled')
  })

  it('0 分有效；末位未评分时新 0 分也视为高于它并挤出', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material', { lowest: 'unscored' })
    const { id, session } = pendingCandidate(database, store, 'zero')
    const result = store.decideCandidate(acceptInput(id, session, SCORE_ZERO))
    expect(result).toEqual({ ok: true, status: 'pooled', poolAdmission: 'evicted', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({ status: 'pooled', score_total: 0 })
    expect(rowOf(database, 'material-last').status).toBe('discarded')
  })

  it('picked 占名额不可挤出：挤最后一个 pooled；全 picked 时新候选丢', () => {
    const { database, store } = seeded()
    for (let index = 0; index < 9; index += 1) {
      insertRow(database, `m-ok-${index}`, 'material', { entered_at: NOW - 100_000 + index * 1_000 })
    }
    insertRow(database, 'm-picked-low', 'material', {
      status: 'picked', picked_post_id: null, entered_at: NOW - 3_000, dims: SCORE_LOW
    })
    const first = pendingCandidate(database, store, 'picked-evict')
    expect(store.decideCandidate(acceptInput(first.id, first.session, SCORE_HIGH)))
      .toEqual({ ok: true, status: 'pooled', poolAdmission: 'evicted', firstGateDecision: true })
    expect(rowOf(database, 'm-picked-low').status).toBe('picked')
    // 现在 10 条中 9 条 pooled（除被挤的）+ picked；把剩余 pooled 全改成 picked（正使用、空链接）。
    database.prepare("update we_media_candidate set status='picked', picked_post_id=null where pool='material' and status='pooled'").run()
    const second = pendingCandidate(database, store, 'all-picked')
    expect(store.decideCandidate(acceptInput(second.id, second.session, SCORE_HIGH)))
      .toEqual({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true })
  })

  it('同笔 supersede 先过准入：满 10 时替换旧条不挤出别人', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const { id, session } = pendingCandidate(database, store, 'supersede')
    const result = store.decideCandidate({
      ...acceptInput(id, session, SCORE_MID), supersedesId: 'material-last'
    })
    expect(result).toEqual({ ok: true, status: 'pooled', poolAdmission: 'admitted', firstGateDecision: true })
    expect(rowOf(database, 'material-last')).toMatchObject({
      status: 'discarded', superseded_by_candidate_id: id
    })
    expect(decisionsOf(database, 'material-last').some((entry) => entry.outcome === 'pool-cap-evicted')).toBe(false)
    expect(rowOf(database, id)).toMatchObject({ status: 'pooled', supersedes_candidate_id: 'material-last' })
  })

  it('新观点被 10 条上限丢弃：新 discarded、旧仍 pooled、旧不写 superseded_by', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const oldBefore = rowOf(database, 'material-last')
    const oldDecisionsBefore = decisionsOf(database, 'material-last')
    const { id, session } = pendingCandidate(database, store, 'supersede-dropped')
    const result = store.decideCandidate({
      ...acceptInput(id, session, SCORE_LOW), supersedesId: 'material-last'
    })
    expect(result).toEqual({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true })
    expect(rowOf(database, id)).toMatchObject({ status: 'discarded' })
    expect(rowOf(database, id).supersedes_candidate_id ?? null).toBeNull()
    expect(rowOf(database, 'material-last')).toEqual(oldBefore)
    expect(decisionsOf(database, 'material-last')).toEqual(oldDecisionsBefore)
    expect(decisionsOf(database, id).filter((entry) => entry.kind !== 'submit').map((entry) => [entry.kind, entry.to_status, entry.outcome])).toEqual([
      ['gate', 'discarded', 'accept'],
      ['discard', 'discarded', 'pool-cap-dropped']
    ])
  })

  it('新观点未过初读（reject 带 supersedesId）：旧观点不动', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const oldBefore = rowOf(database, 'material-last')
    const oldDecisionsBefore = decisionsOf(database, 'material-last')
    const { id, session } = pendingCandidate(database, store, 'supersede-reject')
    const result = store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'reject', canWrite: 'unwritable',
      validityKind: 'none', score: SCORE_LOW, reason: '不收', supersedesId: 'material-last'
    })
    expect(result).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'supersedesId-outcome' })
    expect(rowOf(database, 'material-last')).toEqual(oldBefore)
    expect(decisionsOf(database, 'material-last')).toEqual(oldDecisionsBefore)
    expect(rowOf(database, id).status).toBe('pending_gate')
  })

  it('并发式两新候选只一个进（同分 65 与满池末位 0）：第二个撞同分丢弃', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const a = pendingCandidate(database, store, 'two-a')
    const b = pendingCandidate(database, store, 'two-b')
    expect(store.decideCandidate(acceptInput(a.id, a.session, SCORE_65)))
      .toEqual({ ok: true, status: 'pooled', poolAdmission: 'evicted', firstGateDecision: true })
    expect(store.decideCandidate(acceptInput(b.id, b.session, SCORE_65)))
      .toEqual({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true })
    expect(store.candidateBoard().pools.material.items).toHaveLength(10)
  })

  it('同会话幂等重放 discarded：返回 status discarded 不重复判/不重复留痕', () => {
    const { database, store } = seeded()
    seedFullPool(database, 'material')
    const { id, session } = pendingCandidate(database, store, 'idem')
    const input = acceptInput(id, session, SCORE_LOW)
    expect(store.decideCandidate(input)).toEqual({ ok: true, status: 'discarded', poolAdmission: 'dropped', firstGateDecision: true })
    const before = decisionsOf(database, id).length
    expect(store.decideCandidate(input)).toEqual({ ok: true, status: 'discarded', idempotent: true })
    expect(decisionsOf(database, id)).toHaveLength(before)
  })
})

function trimPortOf(
  store: ReturnType<typeof createPublishBoardStore>,
  backupDir: string
): CandidateJobPort {
  return {
    hasPoolOverCap: () => store.hasPoolOverCap(),
    poolTrimPlan: (context?: CandidateReadContext) => store.poolTrimPlan(context),
    applyPoolTrim: (plan: PoolTrimPlan) => store.applyPoolTrim(plan),
    poolTrimBackupDir: () => backupDir,
    hasUnscoredCandidates: () => store.hasUnscoredCandidates()
  } as unknown as CandidateJobPort
}

function fakeLog() {
  const entries: Array<{ level: string; message: string; metadata?: Record<string, unknown> }> = []
  return {
    entries,
    log: async (entry: { level: 'debug' | 'info' | 'warn' | 'error'; message: string; metadata?: Record<string, unknown> }) => {
      entries.push(entry)
    }
  }
}

function seedLegacyPool(database: DatabaseSync, pool: CandidatePool, count: number): string[] {
  const ids: string[] = []
  const dimsList: CandidateScoreDims[] = [
    SCORE_LOW, SCORE_MID, SCORE_HIGH, SCORE_ZERO, SCORE_65
  ]
  for (let index = 0; index < count; index += 1) {
    const id = `${pool}-legacy-${String(index).padStart(2, '0')}`
    insertRow(database, id, pool, {
      entered_at: NOW - 500_000 + index * 1_000,
      dims: dimsList[index % dimsList.length]
    })
    ids.push(id)
  }
  return ids
}

describe('§9.20 一次性整理作业（we-media.candidate-pool-trim）', () => {
  it('素材 66→10（picked 必留）、观点 16→10；写备份文件；62 条 discarded + decision；重跑 no-op', async () => {
    const { database, store } = seeded()
    const materialIds = seedLegacyPool(database, 'material', 66)
    seedLegacyPool(database, 'view', 16)
    // 一条很低分的 picked 必须保留（占名额不被裁）。
    const pickedId = materialIds[0]!
    database.prepare("update we_media_candidate set status='picked', picked_post_id=null where id = ?").run(pickedId)
    const dir = mkdtempSync(join(tmpdir(), 'trim-job-'))
    try {
      const log = fakeLog()
      const syncs: boolean[] = []
      const { setCandidatePoolTrimScheduleSync } = await import('../candidates/candidateJobPorts')
      setCandidatePoolTrimScheduleSync((has) => { syncs.push(has) })
      await runCandidatePoolTrimJob({ log: log.log }, { port: trimPortOf(store, dir), now: () => NOW })
      setCandidatePoolTrimScheduleSync(undefined)
      expect(syncs).toEqual([false])
      const material = store.candidateBoard().pools.material
      const view = store.candidateBoard().pools.view
      expect(material.items).toHaveLength(10)
      expect(material.items.some((row) => row.id === pickedId)).toBe(true)
      expect(view.items).toHaveLength(10)
      expect((database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n).toBe(56)
      const discardedDecisions = database.prepare(
        "select count(*) as n from we_media_candidate_decision where outcome='pool-cap-trim'"
      ).get() as { n: number }
      expect(discardedDecisions.n).toBe(62)
      const files = readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')
      const parsed = JSON.parse(files) as { hotBoardState: string; plan: { material: { visible: number; discard: string[] } } }
      expect(parsed.hotBoardState).toBe('unavailable')
      expect(parsed.plan.material.visible).toBe(66)
      expect(parsed.plan.material.discard).toHaveLength(56)
      expect(store.hasPoolOverCap()).toBe(false)

      const before = (database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n
      const log2 = fakeLog()
      await runCandidatePoolTrimJob({ log: log2.log }, { port: trimPortOf(store, dir), now: () => NOW + 1 })
      expect((database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n).toBe(before)
      expect(log2.entries.some((entry) => entry.message.includes('nothing over cap'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('仍有待重评（旧版本分）→ 本轮 no-op 保留调度、不写备份不裁', async () => {
    const { database, store } = seeded()
    const ids = seedLegacyPool(database, 'material', 40)
    database.prepare('update we_media_candidate set score_version = 1 where id = ?').run(ids[0]!)
    const dir = mkdtempSync(join(tmpdir(), 'trim-job-pending-'))
    try {
      const log = fakeLog()
      const syncs: boolean[] = []
      const { setCandidatePoolTrimScheduleSync } = await import('../candidates/candidateJobPorts')
      setCandidatePoolTrimScheduleSync((has) => { syncs.push(has) })
      await runCandidatePoolTrimJob({ log: log.log }, { port: trimPortOf(store, dir), now: () => NOW })
      setCandidatePoolTrimScheduleSync(undefined)
      expect(syncs).toEqual([true])
      expect((database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n).toBe(0)
      expect(existsSync(dir) && require('node:fs').readdirSync(dir).length > 0).toBe(false)
      expect(log.entries.some((entry) => entry.message.includes('waiting for pending scores'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('备份写失败 → 本轮不裁、保留调度、不删记录', async () => {
    const { database, store } = seeded()
    seedLegacyPool(database, 'material', 40)
    const dir = mkdtempSync(join(tmpdir(), 'trim-job-fail-'))
    try {
      const log = fakeLog()
      const syncs: boolean[] = []
      const { setCandidatePoolTrimScheduleSync } = await import('../candidates/candidateJobPorts')
      setCandidatePoolTrimScheduleSync((has) => { syncs.push(has) })
      await runCandidatePoolTrimJob({ log: log.log }, {
        port: trimPortOf(store, dir), now: () => NOW,
        writeBackup: () => { throw new Error('disk full') }
      })
      setCandidatePoolTrimScheduleSync(undefined)
      expect(syncs).toEqual([true])
      expect((database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n).toBe(0)
      expect(existsSync(dir) && require('node:fs').readdirSync(dir).length > 0).toBe(false)
      expect(log.entries.some((entry) => entry.level === 'warn' && entry.message.includes('backup failed'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('§9.20 trim 等重评清空后继续收口：先等待 no-op，重评版本到齐后再裁到 10', async () => {
    const { database, store } = seeded()
    const ids = seedLegacyPool(database, 'material', 40)
    database.prepare('update we_media_candidate set score_version = 1 where id = ?').run(ids[0]!)
    const dir = mkdtempSync(join(tmpdir(), 'trim-job-after-score-'))
    try {
      const syncs: boolean[] = []
      const { setCandidatePoolTrimScheduleSync } = await import('../candidates/candidateJobPorts')
      setCandidatePoolTrimScheduleSync((has) => { syncs.push(has) })
      const firstLog = fakeLog()
      await runCandidatePoolTrimJob({ log: firstLog.log }, { port: trimPortOf(store, dir), now: () => NOW })
      expect(store.hasPoolOverCap()).toBe(true)
      expect((database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n).toBe(0)
      // 重评完成（全部升到 version=2）后再跑 trim，应继续收口到 10。
      database.prepare("update we_media_candidate set score_version = 3 where pool='material'").run()
      const secondLog = fakeLog()
      await runCandidatePoolTrimJob({ log: secondLog.log }, { port: trimPortOf(store, dir), now: () => NOW + 1 })
      setCandidatePoolTrimScheduleSync(undefined)
      expect(syncs).toEqual([true, false])
      expect(store.candidateBoard().pools.material.items).toHaveLength(10)
      expect((database.prepare("select count(*) as n from we_media_candidate where pool='material' and status='discarded'").get() as { n: number }).n).toBe(30)
      expect(secondLog.entries.some((entry) => entry.message.includes('trimmed'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
