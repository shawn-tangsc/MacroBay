import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'
import { readDshRunUsages } from '@platform/ai/agent/capabilities/runtime'
import { setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'

import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from './marketAnalysisSqlite'
import { recordRunLog } from './workLogRunLogTestHelper'

/**
 * 殿行「这一次花了多少」（用户 2026-12-12 派）。
 *
 * 判据三条：
 * 1. 一单两次调用 → `payload.tokens.calls = 2`，`input` / `output` 是两次之和；
 * 2. 端口不给用量 → 只写调用次数，`input` / `output` **缺席**（不写 0、不写「未知」）；
 * 3. 一次调用都没有／数不出来 → 整个 `tokens` 键不出现，行照写。
 *
 * 另有一条红线用例：`readProgress().usage` 那个数字是**字符数**，不是 token——这里没有任何
 * 路径会把它写进 `tokens`（它压根不被接受为用量输入）。
 */

const T0 = '2026-12-12T10:00:00.000Z'
const T1 = '2026-12-12T10:05:00.000Z'

function seedRun(database: DatabaseSync): void {
  database.prepare(`insert into mi_analysis_event_groups
    (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,revision,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('g1', 1, 'open', 'market', 'm1', T0, T0, T1, '[]', 0, 0, 1, T0, T0)
  database.prepare(`insert into mi_analysis_snapshots
    (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,created_at,policy_version)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('s1', 1, 'g1', T0, T0, 'h1', 'p1', '{}', '[]', '[]', '[]', '{}', T0, '1')
  database.prepare(`insert into mi_analysis_runs
    (id,schema_version,analysis_kind,module_id,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,policy_version,prompt_version,skill_version,output_schema_version,queued_at,started_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'run-1', 1, 'market', 'market-state', 'g1', 's1', 'h1', 'initial',
    'signal.market-state.range-break-btc', 'idem:run-1', 'running', 1, '1', '1', '1', 1, T0, T0
  )
}

function insertIo(database: DatabaseSync, index: number): void {
  database.prepare(`insert into mi_analysis_io
    (id,schema_version,analysis_run_id,call_index,call_kind,prompt_bytes,output_status,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?)`).run(`io-${index}`, 1, 'run-1', index, 'dialogue', 100, 'ok', T0, T0)
}

function tokensOf(database: DatabaseSync): unknown {
  const row = database.prepare('select payload_json from agent_hall_work_log order by seq desc limit 1').get() as { payload_json?: unknown } | undefined
  const payload = JSON.parse(String(row?.payload_json ?? '{}')) as { tokens?: unknown }
  return payload.tokens
}

function writeDshSession(home: string): void {
  // DSH 的会话文件是「一行一帧」的多帧 zstd；这里造同一形状，真读一遍。
  const dir = join(home, 'sessions', 'ws', 'session-monkey')
  mkdirSync(dir, { recursive: true })
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'agent/inbox/spliced', data: { inserted: [{ source: { rpcId: 'analysis:run-1:1' } }] } },
    { type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 10 } } },
    { type: 'turn/end', data: { turn: 1 } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'agent/inbox/spliced', data: { inserted: [{ source: { rpcId: 'analysis:run-1:2' } }] } },
    { type: 'assistant/message', data: { turn: 2, step: 1, usage: { inputTokens: 30, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } } },
    { type: 'user/message', data: { content: [{ type: 'text', text: '提醒' }] } },
    { type: 'assistant/message', data: { turn: 2, step: 2, usage: { inputTokens: 7, outputTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 0 } } }
  ]
  writeFileSync(
    join(dir, 'session.v4.jsonl.zstd'),
    Buffer.concat(events.map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`))))
  )
}

describe('殿行的 tokens：只写真拿到的', () => {
  it('一单两次调用：calls=2，input/output 是两次之和', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      runUsagesOf: () => [{ input: 1200, output: 300, cached: 900 }, { input: 800, output: 200 }]
    })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)

    expect(recordRunLog(repository.workLogWrites, 'run-1', 'succeeded', T1)).toBe(true)
    expect(tokensOf(sqlite.database)).toEqual({ calls: 2, input: 2000, output: 500, cached: 900 })
    sqlite.close()
  })

  it('不给逐次用量：只写调用次数，input/output/cached 缺席（不写 0）', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)

    expect(recordRunLog(repository.workLogWrites, 'run-1', 'succeeded', T1)).toBe(true)
    const tokens = tokensOf(sqlite.database) as Record<string, unknown>
    expect(tokens).toEqual({ calls: 2 })
    for (const key of ['input', 'output', 'cached']) expect(key in tokens).toBe(false)
    sqlite.close()
  })

  it('一次调用都没有：整个 tokens 键不出现，行照写', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)

    expect(recordRunLog(repository.workLogWrites, 'run-1', 'succeeded', T1)).toBe(true)
    const row = sqlite.database.prepare('select status, payload_json from agent_hall_work_log order by seq desc limit 1').get() as { status?: string; payload_json?: string } | undefined
    expect(row?.status).toBe('succeeded')
    expect(tokensOf(sqlite.database)).toBeUndefined()
    sqlite.close()
  })

  it('坏用量（负数/NaN）当缺席：不写坏值，也不因此少写调用次数', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      runUsagesOf: () => [{ input: Number.NaN, output: -5 }, { input: 700 }]
    })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)

    expect(recordRunLog(repository.workLogWrites, 'run-1', 'succeeded', T1)).toBe(true)
    expect(tokensOf(sqlite.database)).toEqual({ calls: 2, input: 700 })
    sqlite.close()
  })

  it('端到端：从真实 DSH 会话日志读到的逐次用量会写进 payload.tokens', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-usage-'))
    writeDshSession(home)

    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({
      storage: sqlite,
      runUsagesOf: (runId) => readDshRunUsages(runId, { dshHome: home, now: Date.now() })
    })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)

    expect(recordRunLog(repository.workLogWrites, 'run-1', 'succeeded', T1)).toBe(true)
    // 两次调用：input 160 + 39（缓存读到/写入都算进整份提示），output 20+8，缓存命中 50+2。
    expect(tokensOf(sqlite.database)).toEqual({ calls: 2, input: 199, output: 28, cached: 52 })
    sqlite.close()
  })

  it('默认装配（不注入 runUsagesOf）也会从 DSH 会话日志写 tokens', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-usage-'))
    writeDshSession(home)
    setDshProcessAccess({
      start: async () => ({ status: 'ready' as const }),
      dshHome: home,
      fetchImpl: (async () => new Response()) as unknown as typeof fetch
    })
    const sqlite = createMarketAnalysisSqlite(':memory:')
    try {
      const repository = createMarketAnalysisRepository({ storage: sqlite })
      seedRun(sqlite.database)
      insertIo(sqlite.database, 1)
      insertIo(sqlite.database, 2)

      expect(recordRunLog(repository.workLogWrites, 'run-1', 'succeeded', T1)).toBe(true)
      expect(tokensOf(sqlite.database)).toEqual({ calls: 2, input: 199, output: 28, cached: 52 })
    } finally {
      setDshProcessAccess(undefined)
      sqlite.close()
    }
  })
})
