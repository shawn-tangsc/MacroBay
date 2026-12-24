import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { analysisIoRetentionPolicy, analysisIoCutoffs } from '../retention/analysisIoRetention'
import { createAnalysisIoStore, migrateAnalysisIo } from './ioStore'

const day = 24 * 3_600_000
const now = Date.UTC(2026, 10, 6, 12, 0, 0)

function store() {
  const database = new DatabaseSync(':memory:')
  migrateAnalysisIo(database)
  // 运行表：判读行（新闻线）靠 `analysis_kind='news'` 认出来，两条窗口的用例都要它。
  database.exec('create table mi_analysis_runs (id text primary key, analysis_kind text)')
  return { database, io: createAnalysisIoStore(database) }
}

const cutoffsOf = (atMs: number) => {
  const cutoffs = analysisIoCutoffs(atMs)
  return { interpretationCutoffIso: cutoffs.interpretation, otherCutoffIso: cutoffs.other }
}

const repeatedPrompt = (size: number) => [{ role: 'user', content: 'x'.repeat(size) }]

describe('the analysis call record', () => {
  /**
   * 「今天实际花了多少次模型调用」是可查的数，不是估算：每次调用一行，失败的调用也有一行。
   * 配额按运行记账，这个数回答的是另一个问题，两者不互相代替。
   */
  it('counts the calls made on or after a cutoff, failures included', () => {
    const { io } = store()
    const midnight = new Date(Date.UTC(2026, 10, 6, 0, 0, 0)).toISOString()
    const beforeMidnight = new Date(Date.UTC(2026, 10, 5, 23, 59, 0)).toISOString()
    io.begin({ analysisRunId: 'mi-ar-1', callIndex: 1, callKind: 'initial', prompt: repeatedPrompt(16), atMs: Date.parse(beforeMidnight) })
    io.begin({ analysisRunId: 'mi-ar-2', callIndex: 1, callKind: 'initial', prompt: repeatedPrompt(16), atMs: Date.parse(midnight) })
    // 第二次调用没拿到答案：它仍然是一次**发生过的**调用，必须计数。
    io.begin({ analysisRunId: 'mi-ar-2', callIndex: 2, callKind: 'repair', prompt: repeatedPrompt(16), atMs: now })
    expect(io.countCreatedSince(midnight)).toBe(2)
    expect(() => io.countCreatedSince('')).toThrow('analysis-io-cutoff-invalid')
  })

  it('stores the rendered prompt before the call and the answer after it, compressed', () => {
    const { io } = store()
    const prompt = repeatedPrompt(8_000)
    const { id } = io.begin({
      analysisRunId: 'mi-ar-1', callIndex: 1, callKind: 'initial', prompt,
      modelProviderId: 'provider', modelId: 'model', promptVersion: 'prompt.v1', timeoutMs: 240_000, atMs: now
    })
    expect(io.complete({ id, outputStatus: 'answered', output: { ok: true }, atMs: now + 1000 })).toBe(true)

    const [row] = io.readByRunId('mi-ar-1')
    expect(row).toMatchObject({ analysisRunId: 'mi-ar-1', callIndex: 1, callKind: 'initial', outputStatus: 'answered', createdAt: new Date(now).toISOString() })
    expect(row!.prompt).toEqual({ state: 'read', value: prompt })
    expect(row!.output).toEqual({ state: 'read', value: { ok: true } })
    expect(row!.promptBytes).toBeGreaterThan(8_000)
    expect(row!.promptSha256).toMatch(/^[a-f0-9]{64}$/)

    // The occupancy is the compressed bytes actually in the columns, not the decoded length.
    const usage = io.usage()
    expect(usage.rows).toBe(1)
    expect(usage.bytes).toBeGreaterThan(0)
    expect(usage.bytes).toBeLessThan(row!.promptBytes!)
  })

  it('keeps one row per call index, so a repair keeps the answer that was thrown away', () => {
    const { io } = store()
    io.begin({ analysisRunId: 'mi-ar-2', callIndex: 1, callKind: 'initial', prompt: 'first', atMs: now })
    io.begin({ analysisRunId: 'mi-ar-2', callIndex: 2, callKind: 'repair', prompt: 'second', atMs: now + 1000 })
    expect(io.readByRunId('mi-ar-2').map(row => row.callKind)).toEqual(['initial', 'repair'])
    expect(() => io.begin({ analysisRunId: 'mi-ar-2', callIndex: 1, callKind: 'initial', prompt: 'again', atMs: now })).toThrow()
  })

  it('records a call whose answer never arrived without inventing one', () => {
    const { io } = store()
    const { id } = io.begin({ analysisRunId: 'mi-ar-3', callIndex: 3, callKind: 'transport-retry', prompt: 'prompt', atMs: now })
    expect(io.complete({ id, outputStatus: 'transport-error', failureDetailCode: 'upstream-aborted', atMs: now + 55_000 })).toBe(true)
    const [row] = io.readByRunId('mi-ar-3')
    expect(row).toMatchObject({ outputStatus: 'transport-error', failureDetailCode: 'upstream-aborted' })
    expect(row!.output).toEqual({ state: 'absent' })
    expect(row!.prompt.state).toBe('read')
  })

  it('withholds a credential-shaped prompt body but still proves a call happened', () => {
    const { io } = store()
    io.begin({ analysisRunId: 'mi-ar-4', callIndex: 1, callKind: 'initial', prompt: 'sk-secret', withheldReason: 'credential-shape', atMs: now })
    const [row] = io.readByRunId('mi-ar-4')
    expect(row).toMatchObject({ withheldReason: 'credential-shape', promptBytes: expect.any(Number), promptSha256: expect.any(String) })
    expect(row!.prompt).toEqual({ state: 'withheld' })
  })

  it('reports a damaged prompt as unreadable instead of empty, and leaves the row for the age policy', () => {
    const { io, database } = store()
    const { id } = io.begin({ analysisRunId: 'mi-ar-5', callIndex: 1, callKind: 'initial', prompt: 'prompt', atMs: now })
    io.complete({ id, outputStatus: 'answered', output: 'answer', atMs: now })
    database.prepare('update mi_analysis_io set prompt_gzip=? where id=?').run(new Uint8Array([1, 2, 3]), id)

    const [row] = io.readByRunId('mi-ar-5')
    expect(row!.prompt).toEqual({ state: 'corrupt' })
    expect(row!.output).toEqual({ state: 'read', value: 'answer' })
    expect(io.usage().rows).toBe(1)
  })

  it('deletes by age first, and reports the bytes on both sides of the pass', () => {
    const { io } = store()
    io.begin({ analysisRunId: 'mi-ar-old', callIndex: 1, callKind: 'initial', prompt: 'old', atMs: now - 31 * day })
    io.begin({ analysisRunId: 'mi-ar-new', callIndex: 1, callKind: 'initial', prompt: 'new', atMs: now - 29 * day })

    const result = io.retention(cutoffsOf(now))
    expect(result.deleted).toBe(1)
    expect(result.bytesBefore).toBeGreaterThan(result.bytesAfter)
    expect(result.bytesAfter).toBeGreaterThan(0)
    expect(result.oldestKeptAtMs).toBe(now - 29 * day)
    expect(io.readByRunId('mi-ar-old')).toEqual([])
    expect(io.readByRunId('mi-ar-new')).toHaveLength(1)
  })

  it('deletes the oldest rows until the compressed bytes are back under the ceiling', () => {
    const { io } = store()
    for (let index = 0; index < 5; index += 1) {
      io.begin({ analysisRunId: `mi-ar-${index}`, callIndex: 1, callKind: 'initial', prompt: `${index}-${'y'.repeat(2_000)}`, atMs: now - (5 - index) * 1000 })
    }
    const usageBefore = io.usage()
    expect(usageBefore.bytes).toBeGreaterThan(0)
    const budget = Math.floor(usageBefore.bytes / 3)

    const result = io.retention({ ...cutoffsOf(now), byteBudgetBytes: budget })
    expect(result.bytesBefore).toBe(usageBefore.bytes)
    expect(result.deleted).toBeGreaterThan(0)
    expect(result.bytesAfter).toBeLessThanOrEqual(budget)
    // Oldest first: everything that survives is newer than everything that went.
    const kept = [0, 1, 2, 3, 4].filter(index => io.readByRunId(`mi-ar-${index}`).length > 0)
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.length).toBeLessThan(5)
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, index) => 5 - kept.length + index))
    expect(io.readByRunId('mi-ar-0')).toEqual([])
  })

  it('reports the same occupancy before and after a pass that had nothing to delete', () => {
    const { io } = store()
    io.begin({ analysisRunId: 'mi-ar-6', callIndex: 1, callKind: 'initial', prompt: 'small', atMs: now })
    const result = io.retention(cutoffsOf(now))
    // "Nothing was deleted" and "the pass never ran" must stay distinguishable in the ledger.
    expect(result.deleted).toBe(0)
    expect(result.bytesBefore).toBe(result.bytesAfter)
    expect(result.bytesBefore).toBeGreaterThan(0)
  })

  it('refuses a completion that names no row and a status that claims a call is still in flight', () => {
    const { io } = store()
    expect(io.complete({ id: 'mi-io-missing', outputStatus: 'answered', output: 'x' })).toBe(false)
    const { id } = io.begin({ analysisRunId: 'mi-ar-7', callIndex: 1, callKind: 'initial', prompt: 'prompt' })
    expect(() => io.complete({ id, outputStatus: 'inflight' })).toThrowError('analysis-io-output-status-invalid')
    expect(analysisIoRetentionPolicy.byteBudget).toBe(100 * 1024 * 1024)
  })
})

describe('成功调用不存原文，判读问答留三十天（用户 2026-12-13）', () => {
  it('成功后明说正文不值得留：行还在、两段正文没了、字节记 0、原因写在 withheld_reason', () => {
    const { io } = store()
    const { id } = io.begin({ analysisRunId: 'mi-ar-mkt', callIndex: 1, callKind: 'initial', prompt: repeatedPrompt(4_000), atMs: now })
    expect(io.complete({ id, outputStatus: 'answered', output: 'answer', retainBodies: false, atMs: now + 1000 })).toBe(true)
    const [row] = io.readByRunId('mi-ar-mkt')
    // 行必须还在：调用次数是读者看得见的数（详情「这次怎么跑了」），删行会让它少算。
    expect(row).toMatchObject({ analysisRunId: 'mi-ar-mkt', outputStatus: 'answered', withheldReason: 'answered-body-dropped' })
    // 题面按「我们主动不留」记（不是 corrupt、也不是 empty）：withheld 就是这一档的意思。
    expect(row!.prompt).toEqual({ state: 'withheld' })
    expect(row!.output).toEqual({ state: 'absent' })
    expect(row!.promptBytes).toBe(0)
    expect(row!.outputBytes).toBe(0)
    // 摘要哈希留着：它证明这一行曾经有过一段题面，正文按口径不进库。
    expect(row!.promptSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(io.usage()).toEqual({ rows: 1, bytes: 0 })
    expect(io.countCreatedSince(new Date(now).toISOString())).toBe(1)
  })

  it('失败与「没说正文不值得留」的调用照旧完整存（那才是要查的）', () => {
    const { io } = store()
    const failed = io.begin({ analysisRunId: 'mi-ar-fail', callIndex: 1, callKind: 'initial', prompt: repeatedPrompt(64), atMs: now })
    io.complete({ id: failed.id, outputStatus: 'transport-error', failureDetailCode: 'timeout', atMs: now })
    const [failedRow] = io.readByRunId('mi-ar-fail')
    expect(failedRow!.prompt).toEqual({ state: 'read', value: repeatedPrompt(64) })
    expect(failedRow!.promptBytes).toBeGreaterThan(0)

    const kept = io.begin({ analysisRunId: 'mi-ar-repair', callIndex: 2, callKind: 'repair', prompt: repeatedPrompt(64), atMs: now })
    io.complete({ id: kept.id, outputStatus: 'answered', output: 'rewritten', atMs: now })
    const [keptRow] = io.readByRunId('mi-ar-repair')
    expect(keptRow!.prompt).toEqual({ state: 'read', value: repeatedPrompt(64) })
    expect(keptRow!.output).toEqual({ state: 'read', value: 'rewritten' })
    expect(keptRow!.withheldReason).toBeNull()
  })

  it('两条窗口各删各的：判读问答三十天、其余七天，同一天的两类行不同命', () => {
    const { database, io } = store()
    database.prepare('insert into mi_analysis_runs values (?,?)').run('mi-ar-news', 'news')
    database.prepare('insert into mi_analysis_runs values (?,?)').run('mi-ar-mkt', 'market')
    // 8 天前：市场那条该走，判读那条该留。
    io.begin({ analysisRunId: 'mi-ar-mkt', callIndex: 1, callKind: 'dialogue', prompt: 'market', atMs: now - 8 * day })
    io.begin({ analysisRunId: 'mi-ar-news', callIndex: 1, callKind: 'dialogue', prompt: 'news', atMs: now - 8 * day })
    // 31 天前：判读那条也该走了。
    io.begin({ analysisRunId: 'mi-ar-news', callIndex: 2, callKind: 'dialogue', prompt: 'older news', atMs: now - 31 * day })

    const result = io.retention(cutoffsOf(now))
    expect(result.deleted).toBe(2)
    expect(result.deletedOther).toBe(1)
    expect(result.deletedInterpretation).toBe(1)
    expect(io.readByRunId('mi-ar-mkt')).toEqual([])
    expect(io.readByRunId('mi-ar-news')).toHaveLength(1)
    expect(io.readByRunId('mi-ar-news')[0]!.callIndex).toBe(1)
  })

  it('窗口边界按「早于截止时刻」删：正好落在截止那一刻的行留着', () => {
    const { database, io } = store()
    database.prepare('insert into mi_analysis_runs values (?,?)').run('mi-ar-mkt', 'market')
    const cutoffs = analysisIoCutoffs(now)
    const edge = Date.parse(cutoffs.other)
    io.begin({ analysisRunId: 'mi-ar-mkt', callIndex: 1, callKind: 'initial', prompt: 'exactly at cutoff', atMs: edge })
    io.begin({ analysisRunId: 'mi-ar-mkt', callIndex: 2, callKind: 'initial', prompt: 'one ms older', atMs: edge - 1 })
    const result = io.retention(cutoffsOf(now))
    expect(result.deletedOther).toBe(1)
    expect(io.readByRunId('mi-ar-mkt')).toHaveLength(1)
    expect(io.readByRunId('mi-ar-mkt')[0]!.callIndex).toBe(1)
  })

  it('没有运行表就分不出判读行：宁可按三十天删，也不按七天误删判读问答', () => {
    const database = new DatabaseSync(':memory:')
    migrateAnalysisIo(database)
    const io = createAnalysisIoStore(database)
    io.begin({ analysisRunId: 'mi-ar-x', callIndex: 1, callKind: 'dialogue', prompt: 'x', atMs: now - 8 * day })
    io.begin({ analysisRunId: 'mi-ar-y', callIndex: 1, callKind: 'dialogue', prompt: 'y', atMs: now - 31 * day })
    const result = io.retention(cutoffsOf(now))
    expect(result.deletedOther).toBe(0)
    expect(result.deletedInterpretation).toBe(1)
    expect(io.readByRunId('mi-ar-x')).toHaveLength(1)
  })
})

describe('运行行已经被别的保留期删掉时（认不出归属）', () => {
  it('按三十天留着，不按七天删：认不出来就不猜它是不是判读', () => {
    const { database, io } = store()
    io.begin({ analysisRunId: 'mi-ar-purged', callIndex: 1, callKind: 'initial', prompt: 'orphan', atMs: now - 8 * day })
    io.begin({ analysisRunId: 'mi-ar-purged', callIndex: 2, callKind: 'initial', prompt: 'orphan old', atMs: now - 31 * day })
    // 运行表里没有这两行对应的运行（结论保留期更短，先被删掉了）。
    const result = io.retention(cutoffsOf(now))
    expect(result.deletedOther).toBe(0)
    expect(result.deletedInterpretation).toBe(1)
    expect(io.readByRunId('mi-ar-purged')).toHaveLength(1)
    database.close()
  })
})

describe('调用行记下换段后的新 part sessionId', () => {
  it('完成时回填 sessionId，读回带出；未传时保持 null', () => {
    const { io } = store()
    const first = io.begin({ analysisRunId: 'mi-ar-session', callIndex: 1, callKind: 'initial', prompt: 'p', atMs: now })
    const second = io.begin({ analysisRunId: 'mi-ar-session', callIndex: 2, callKind: 'repair', prompt: 'p2', atMs: now })
    io.complete({ id: first.id, outputStatus: 'answered', output: 'ok', sessionId: 'session-fresh', atMs: now + 1 })
    io.complete({ id: second.id, outputStatus: 'answered', output: 'ok', atMs: now + 2 })

    const rows = io.readByRunId('mi-ar-session')
    expect(rows.map((row) => row.sessionId)).toEqual(['session-fresh', null])
  })

  it('旧库没有 session_id 列：迁移补列，旧行读回 null（不编造）', () => {
    const database = new DatabaseSync(':memory:')
    database.exec(`create table mi_analysis_io (
      id text primary key, schema_version integer not null, analysis_run_id text not null, call_index integer not null,
      call_kind text not null, model_provider_id text, model_id text, prompt_version text, timeout_ms integer,
      prompt_gzip blob, prompt_bytes integer, prompt_sha256 text, output_gzip blob, output_bytes integer,
      output_sha256 text, output_status text not null, failure_detail_code text, withheld_reason text,
      created_at text not null, updated_at text not null, unique(analysis_run_id, call_index)
    )`)
    database.prepare(`insert into mi_analysis_io
      (id,schema_version,analysis_run_id,call_index,call_kind,output_status,created_at,updated_at)
      values (?,?,?,?,?,?,?,?)`).run('old-row', 1, 'mi-ar-old', 1, 'initial', 'answered', new Date(now).toISOString(), new Date(now).toISOString())
    migrateAnalysisIo(database)
    const io = createAnalysisIoStore(database)
    const [old] = io.readByRunId('mi-ar-old')
    expect(old?.sessionId).toBeNull()

    const fresh = io.begin({ analysisRunId: 'mi-ar-old', callIndex: 2, callKind: 'repair', prompt: 'p', atMs: now })
    io.complete({ id: fresh.id, outputStatus: 'answered', output: 'ok', sessionId: 'session-new', atMs: now + 1 })
    expect(io.readByRunId('mi-ar-old').map((row) => row.sessionId)).toEqual([null, 'session-new'])
    database.close()
  })
})
