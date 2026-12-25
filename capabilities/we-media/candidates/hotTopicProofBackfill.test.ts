import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import type {
  EnsureHotTopicProofResult,
  HotTopicProof
} from '@capabilities/intelligence/browser'
import { createPublishBoardStore, type PublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { runCandidateSourceSyncJob } from './candidateSourceSyncJob'
import { setHotTopicProofBackfillDataDir } from './hotTopicProofBackfill'

const NOW = 100_000_000_000

const proof: HotTopicProof = {
  sourceName: 'CoinDesk',
  sourceUrl: 'https://www.coindesk.com/markets/btc-etf/',
  evidence: 'Bitcoin ETF inflows returned on Friday.',
  evidenceKind: 'fetched-article',
  fetchedAt: '2026-12-26T01:00:00.000Z'
}

const baseSubmit = {
  pool: 'material' as const,
  contentKind: 'link' as const,
  text: '#话题（币安广场热榜第 1 名 · 浏览 100）',
  title: '#话题',
  url: 'https://www.binance.com/zh-CN/square/hashtag/topic-a',
  providerKind: 'agent' as const,
  providerId: 'zodiac-monkey',
  providerLabel: '申猴',
  sourceKind: 'analysis' as const,
  sourceRef: 'square-hot-topic:topic-a',
  sourceLabel: '#话题',
  idempotencyKey: 'hot-topic:topic-a'
}

const directories: string[] = []
afterEach(() => {
  setCandidateToolPort(undefined)
  setHotTopicProofBackfillDataDir(undefined)
  for (const dir of directories) rmSync(dir, { recursive: true, force: true })
  directories.length = 0
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'we-media-proof-backfill-'))
  directories.push(dir)
  return dir
}

function seeded(): { database: DatabaseSync; store: PublishBoardStore; dataDir: string } {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  const dataDir = tempDir()
  setHotTopicProofBackfillDataDir(dataDir)
  return { database, store, dataDir }
}

function submit(store: PublishBoardStore, overrides: Partial<typeof baseSubmit> & { slug?: string } = {}): string {
  const slug = overrides.slug ?? 'topic-a'
  const { slug: _slug, ...rest } = overrides
  const result = store.submitCandidate({
    ...baseSubmit,
    text: `#${slug}（币安广场热榜第 1 名 · 浏览 100）`,
    title: `#${slug}`,
    url: `https://www.binance.com/zh-CN/square/hashtag/${slug}`,
    sourceRef: `square-hot-topic:${slug}`,
    sourceLabel: `#${slug}`,
    idempotencyKey: `hot-topic:${slug}`,
    ...rest
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

function decisionsOf(database: DatabaseSync, id: string): Array<Record<string, unknown>> {
  return database.prepare('select * from we_media_candidate_decision where candidate_id = ? order by id asc')
    .all(id) as Array<Record<string, unknown>>
}

function emptyPort(ensure: (input: unknown) => Promise<EnsureHotTopicProofResult>): PostCandidateSourceReadPort {
  return {
    readWorthyTopics: async () => ({ state: 'empty', cause: 'no-worthy' }),
    readBloggerPosts: async () => ({ state: 'empty', cause: 'no-posts' }),
    readNewsMaterials: async () => ({ state: 'empty', cause: 'no-judged' }),
    readNewHotTopics: async () => ({ state: 'empty', cause: 'no-new-topics' }),
    ensureHotTopicProof: ensure as never
  }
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

function backupFiles(dataDir: string): string[] {
  try {
    return readdirSync(join(dataDir, 'backups')).filter(name => name.startsWith('we-media-hot-topic-proof-backfill-'))
  } catch {
    return []
  }
}

function jsonFiles(dataDir: string): string[] {
  return backupFiles(dataDir).filter(name => name.endsWith('.json') && !name.endsWith('.audit.json'))
}

describe('旧未采用热点候选一次性补证/撤下（#85 阶段三）', () => {
  it('proven pending_gate：同条更新 text（事实行+来源/证据行）与 url、重算 content_hash；先写 0600 备份+审计，二次运行不重复备份', async () => {
    const { database, store, dataDir } = seeded()
    const id = submit(store)
    const before = rowOf(database, id)
    const ensure = vi.fn(async () => ({ state: 'proven' as const, proof }))
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW })
    const after = rowOf(database, id)
    expect(after).toMatchObject({
      id, status: 'pending_gate', pool: 'material',
      text: '#topic-a（币安广场热榜第 1 名 · 浏览 100）\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.',
      url: 'https://www.coindesk.com/markets/btc-etf/',
      source_ref: 'square-hot-topic:topic-a', idempotency_key: 'hot-topic:topic-a',
      source_kind: 'analysis', provider_id: 'zodiac-monkey', title: '#topic-a'
    })
    expect(after.content_hash).not.toBe(before.content_hash)
    expect(rowOf(database, id).status).toBe('pending_gate')
    expect(decisionsOf(database, id).map(entry => entry.kind)).toEqual(['submit'])

    const files = jsonFiles(dataDir)
    expect(files).toHaveLength(1)
    const backupPath = join(dataDir, 'backups', files[0]!)
    expect(statSync(backupPath).mode & 0o777).toBe(0o600)
    const backup = JSON.parse(readFileSync(backupPath, 'utf8')) as {
      runId: string
      candidates: Array<Record<string, unknown>>
      decisions: Array<Record<string, unknown>>
    }
    expect(backup.runId).toBeTruthy()
    expect(backup.candidates).toHaveLength(1)
    expect(backup.candidates[0]).toMatchObject({
      id, status: 'pending_gate', text: before.text, url: before.url,
      content_hash: before.content_hash, source_ref: 'square-hot-topic:topic-a',
      gate_session_id: null, updated_at: before.updated_at
    })
    expect(backup.decisions.some(entry => entry.candidate_id === id && entry.kind === 'submit')).toBe(true)

    const auditName = files[0]!.replace(/\.json$/u, '.audit.json')
    const audit = JSON.parse(readFileSync(join(dataDir, 'backups', auditName), 'utf8')) as {
      entries: Array<Record<string, unknown>>
    }
    expect(audit.entries[0]).toMatchObject({
      runId: backup.runId, slug: 'topic-a', candidateId: id, state: 'pending_gate',
      proofState: 'proven', previousStatus: 'pending_gate', previousUrl: before.url,
      newUrl: proof.sourceUrl, action: 'enrich', reason: null
    })
    expect(entries.some(entry => entry.metadata?.marker === 'mi.we-media.hot-topic-proof-backfill')).toBe(true)

    // 第二轮：候选已是最新 text/url；不重复备份、不重复写。
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW + 60_000 })
    expect(jsonFiles(dataDir)).toHaveLength(1)
    expect(rowOf(database, id).text).toBe(after.text)
    expect(rowOf(database, id).updated_at).toBe(after.updated_at)
  })

  it('proven pooled：按既有 enrich 回 pending_gate + content-updated recheck，清分并更新 text/url；备份保留 pooled 状态', async () => {
    const { database, store, dataDir } = seeded()
    const id = submit(store)
    const claimed = store.claimNextPendingGate('sess-1')
    expect(claimed?.candidate.id).toBe(id)
    expect(store.decideCandidate({
      candidateId: id, sessionId: 'sess-1', outcome: 'accept',
      score: { audience: 3, hook: 2, wallet: 2, timing: 2, source: 2, writable: 2 },
      canWrite: 'writable', validityKind: 'none'
    })).toMatchObject({ ok: true, status: 'pooled' })
    const before = rowOf(database, id)
    const ensure = vi.fn(async () => ({ state: 'proven' as const, proof }))
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW + 60_000 })
    const after = rowOf(database, id)
    expect(after).toMatchObject({
      status: 'pending_gate', url: proof.sourceUrl,
      text: '#topic-a（币安广场热榜第 1 名 · 浏览 100）\n\n来源：CoinDesk · Bitcoin ETF inflows returned on Friday.',
      score_total: null, score_content_hash: null
    })
    expect(store.candidateDetail(id)?.recentDecision).toMatchObject({
      kind: 'recheck', fromStatus: 'pooled', toStatus: 'pending_gate', outcome: 'content-updated'
    })
    const backup = JSON.parse(readFileSync(join(dataDir, 'backups', jsonFiles(dataDir)[0]!), 'utf8')) as {
      candidates: Array<Record<string, unknown>>
    }
    expect(backup.candidates[0]).toMatchObject({ status: 'pooled', url: before.url, text: before.text })
  })

  it('unproven/filtered → discard 留痕 hot-topic-proof-unproven；exhausted → hot-topic-proof-unavailable；备份含旧行与 decision', async () => {
    const { database, store, dataDir } = seeded()
    const unprovenId = submit(store, { slug: 'topic-u' })
    const exhaustedId = submit(store, { slug: 'topic-e' })
    const ensure = vi.fn(async (input: unknown) => {
      const slug = (input as { slug: string }).slug
      return slug === 'topic-u'
        ? { state: 'unproven' as const }
        : { state: 'exhausted' as const }
    })
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW })
    expect(rowOf(database, unprovenId)).toMatchObject({ status: 'discarded', status_reason: 'hot-topic-proof-unproven' })
    expect(rowOf(database, exhaustedId)).toMatchObject({ status: 'discarded', status_reason: 'hot-topic-proof-unavailable' })
    expect(decisionsOf(database, unprovenId).at(-1)).toMatchObject({
      kind: 'discard', from_status: 'pending_gate', to_status: 'discarded', outcome: 'discarded',
      reason: 'hot-topic-proof-unproven', decided_by_kind: 'system', decided_by: 'hot-topic-proof-backfill'
    })
    expect(decisionsOf(database, exhaustedId).at(-1)).toMatchObject({
      kind: 'discard', reason: 'hot-topic-proof-unavailable', decided_by_kind: 'system', decided_by: 'hot-topic-proof-backfill'
    })
    const files = jsonFiles(dataDir)
    expect(files).toHaveLength(1)
    const backup = JSON.parse(readFileSync(join(dataDir, 'backups', files[0]!), 'utf8')) as {
      candidates: Array<Record<string, unknown>>
      decisions: Array<Record<string, unknown>>
    }
    expect(backup.candidates.map(row => row.id).sort()).toEqual([unprovenId, exhaustedId].sort())
    expect(backup.candidates.every(row => row.status === 'pending_gate')).toBe(true)
    expect(backup.decisions.filter(row => row.kind === 'discard')).toHaveLength(0)
    const audit = JSON.parse(readFileSync(join(dataDir, 'backups', files[0]!.replace(/\.json$/u, '.audit.json')), 'utf8')) as {
      entries: Array<Record<string, unknown>>
    }
    expect(audit.entries.find(entry => entry.slug === 'topic-u')).toMatchObject({
      action: 'discard', reason: 'hot-topic-proof-unproven', newUrl: null
    })
    expect(audit.entries.find(entry => entry.slug === 'topic-e')).toMatchObject({
      action: 'discard', reason: 'hot-topic-proof-unavailable'
    })
  })

  it('unavailable 有重试额度：候选暂不撤、不变、不建备份；ensure 抛错也不撤', async () => {
    const { database, store, dataDir } = seeded()
    const id = submit(store)
    const before = rowOf(database, id)
    const ensure = vi.fn(async (input: unknown) => ({ state: 'unavailable' as const, reason: (input as { slug: string }).slug === 'topic-a' ? 'fetch-error' : 'provider-not-ready' }))
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW })
    expect(rowOf(database, id)).toEqual(before)
    expect(jsonFiles(dataDir)).toHaveLength(0)

    const throwingId = submit(store, { slug: 'topic-t' })
    const beforeThrowing = rowOf(database, throwingId)
    const throwingEnsure = vi.fn(async () => { throw new Error('ensure-failed') })
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(throwingEnsure), now: () => NOW + 1_000 })
    expect(rowOf(database, throwingId)).toEqual(beforeThrowing)
    expect(jsonFiles(dataDir)).toHaveLength(0)
  })

  it('gate-in-flight 的 pending_gate 跳过（不调 ensure、不打断初读）；picked/used/gate_failed/rejected 不动', async () => {
    const { database, store, dataDir } = seeded()
    const inFlightId = submit(store, { slug: 'topic-inflight' })
    expect(store.claimNextPendingGate('sess-inflight')?.candidate.id).toBe(inFlightId)
    const inFlightBefore = rowOf(database, inFlightId)

    const terminal: Array<[string, string]> = [
      ['topic-picked', 'picked'], ['topic-used', 'used'], ['topic-gate-failed', 'gate_failed'], ['topic-rejected', 'rejected']
    ]
    const ids: string[] = []
    for (const [slug, status] of terminal) {
      const id = submit(store, { slug })
      ids.push(id)
      database.prepare('update we_media_candidate set status = ?, status_reason = ? where id = ?').run(status, `legacy-${status}`, id)
    }
    const beforeTerminal = ids.map(id => rowOf(database, id))
    const ensure = vi.fn(async () => ({ state: 'unproven' as const }))
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW })
    expect(rowOf(database, inFlightId)).toEqual(inFlightBefore)
    expect(ids.map(id => rowOf(database, id))).toEqual(beforeTerminal)
    expect(ensure).not.toHaveBeenCalled()
    expect(jsonFiles(dataDir)).toHaveLength(0)
  })

  it('备份可按 JSON 人工回滚：恢复候选原字段并移除本次 system discard 决策', async () => {
    const { database, store, dataDir } = seeded()
    const id = submit(store)
    const before = rowOf(database, id)
    const ensure = vi.fn(async () => ({ state: 'unproven' as const }))
    const { log } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW })
    expect(rowOf(database, id).status).toBe('discarded')
    const files = jsonFiles(dataDir)
    const backup = JSON.parse(readFileSync(join(dataDir, 'backups', files[0]!), 'utf8')) as {
      candidates: Array<Record<string, unknown>>
    }
    const old = backup.candidates[0]! as Record<string, string | number | null>
    database.prepare(
      `update we_media_candidate set status = ?, status_reason = ?, status_by = ?, status_at = ?, text = ?, url = ?, content_hash = ?, updated_at = ? where id = ?`
    ).run(old.status, old.status_reason, old.status_by, old.status_at, old.text, old.url, old.content_hash, old.updated_at, id)
    database.prepare(`delete from we_media_candidate_decision where candidate_id = ? and decided_by = 'hot-topic-proof-backfill'`).run(id)
    expect(rowOf(database, id)).toEqual(before)
    expect(decisionsOf(database, id).map(entry => entry.kind)).toEqual(['submit'])
  })

  it('proven 但合成正文超 20,000 字：证据不截断、不写候选、不建/不重复建备份，记诊断', async () => {
    const { database, store, dataDir } = seeded()
    const id = submit(store)
    const before = rowOf(database, id)
    const oversized = { ...proof, evidence: 'A'.repeat(21_000) }
    const ensure = vi.fn(async () => ({ state: 'proven' as const, proof: oversized }))
    const { log, entries } = fakeLog()
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW })
    expect(rowOf(database, id)).toEqual(before)
    expect(jsonFiles(dataDir)).toHaveLength(0)
    expect(entries.some(entry => entry.metadata?.reason === 'candidate-text-too-long')).toBe(true)
    await runCandidateSourceSyncJob({ log }, { port: emptyPort(ensure), now: () => NOW + 60_000 })
    expect(rowOf(database, id)).toEqual(before)
    expect(jsonFiles(dataDir)).toHaveLength(0)
  })

  it('enrich 持续失败时不每 5 分钟重复备份同一批：复用已有快照备份，候选不动', async () => {
    const { database, store, dataDir } = seeded()
    const id = submit(store)
    const before = rowOf(database, id)
    const ensure = vi.fn(async () => ({ state: 'proven' as const, proof }))
    const { log } = fakeLog()
    const failingEnrich = () => ({ ok: false as const, reason: 'invalid-shape' as const, detail: 'text' })
    await runCandidateSourceSyncJob({ log }, {
      port: emptyPort(ensure), now: () => NOW, enrich: failingEnrich
    })
    expect(jsonFiles(dataDir)).toHaveLength(1)
    expect(rowOf(database, id)).toEqual(before)
    await runCandidateSourceSyncJob({ log }, {
      port: emptyPort(ensure), now: () => NOW + 300_000, enrich: failingEnrich
    })
    expect(jsonFiles(dataDir)).toHaveLength(1)
    expect(rowOf(database, id)).toEqual(before)
  })
})
