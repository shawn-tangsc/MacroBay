import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'
import { readDshRunUsages, setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'
import { beginAgentTask } from '@platform/agent-hall/ai/agentTaskHandle'

import { registerAnalysisRunTaskHandle, clearAnalysisRunTaskHandlesForTests } from '@platform/ai/analysis-run/run/taskHandles'
import { createMarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createRunLogRecorder } from '@platform/ai/analysis-run/store/runLog'
import { runUsageInputsOf, type RunCallUsage } from '@platform/agent-hall/read/workLogRunTokens'

/**
 * 殿行「这一次花了多少」接入统一入口累计（§9.11）。
 *
 * 1. DSH 会话日志的逐次用量报给句柄，入口累计后写终态行 `payload.tokens`；
 * 2. 没有逐次用量时只按 `mi_analysis_io` 的调用次数报，不写 0 冒充 token；
 * 3. 一次调用都没有 → `calls: 0` + `tokensUnavailable: true`（不补 0）；
 * 4. 坏用量字段当缺席。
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

function latestPayload(database: DatabaseSync): Record<string, unknown> {
  const row = database.prepare('select payload_json from agent_hall_work_log order by seq desc limit 1').get() as { payload_json?: unknown } | undefined
  return JSON.parse(String(row?.payload_json ?? '{}')) as Record<string, unknown>
}

/** 按生产路径：runLogRowFor（不含 tokens）→ 句柄 start → 报用量 → 句柄 finish（入口写 tokens）。 */
function runThroughHandle(
  sqlite: ReturnType<typeof createMarketAnalysisSqlite>,
  repository: ReturnType<typeof createMarketAnalysisRepository>,
  usages: (runId: string) => readonly RunCallUsage[] | undefined
): void {
  const row = repository.workLogWrites.runLogRowFor('run-1', 'succeeded')
  if (row === undefined) throw new Error('run log row missing')
  const handle = beginAgentTask({
    actorId: row.actorKey,
    workKey: row.workKey,
    titleKey: row.titleKey,
    goal: '',
    ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
    ...(row.moduleId === null ? {} : { moduleId: row.moduleId }),
    detailRef: row.detailRef,
    ...(row.payload === undefined ? {} : { payload: row.payload })
  })
  registerAnalysisRunTaskHandle('run-1', handle)
  const recorder = createRunLogRecorder({
    database: sqlite.database,
    workLogPoints: repository.workLogWrites,
    runUsageInputsOf: (runId) => runUsageInputsOf(sqlite.database, runId, usages(runId))
  })
  recorder.succeeded('run-1', T1)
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

afterEach(() => {
  clearAnalysisRunTaskHandlesForTests()
  setDshProcessAccess(undefined)
})

describe('殿行的 tokens：入口累计，只写真拿到的', () => {
  it('一单两次调用：calls=2，input/output/cached 是两次之和', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)
    runThroughHandle(sqlite, repository, () => [{ input: 1200, output: 300, cached: 900 }, { input: 800, output: 200 }])
    expect(latestPayload(sqlite.database).tokens).toEqual({ calls: 2, input: 2000, output: 500, cached: 900 })
    sqlite.close()
  })

  it('不给逐次用量：只写调用次数，input/output/cached 缺席（不写 0）', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)
    runThroughHandle(sqlite, repository, () => undefined)
    const payload = latestPayload(sqlite.database)
    expect(payload.tokens).toEqual({ calls: 2 })
    const tokens = payload.tokens as Record<string, unknown>
    for (const key of ['input', 'output', 'cached']) expect(key in tokens).toBe(false)
    sqlite.close()
  })

  it('一次调用都没有：写 calls:0 + tokensUnavailable（不补 0）', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)
    runThroughHandle(sqlite, repository, () => undefined)
    expect(latestPayload(sqlite.database).tokens).toEqual({ calls: 0 })
    expect(latestPayload(sqlite.database).tokensUnavailable).toBe(true)
    sqlite.close()
  })

  it('坏用量（负数/NaN）当缺席：不写坏值，也不因此少写调用次数', () => {
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)
    runThroughHandle(sqlite, repository, () => [{ input: Number.NaN, output: -5 }, { input: 700 }])
    expect(latestPayload(sqlite.database).tokens).toEqual({ calls: 2, input: 700 })
    sqlite.close()
  })

  it('端到端：从真实 DSH 会话日志读到的逐次用量报给句柄，写成 payload.tokens', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-usage-'))
    writeDshSession(home)
    const sqlite = createMarketAnalysisSqlite(':memory:')
    const repository = createMarketAnalysisRepository({ storage: sqlite })
    seedRun(sqlite.database)
    insertIo(sqlite.database, 1)
    insertIo(sqlite.database, 2)
    runThroughHandle(sqlite, repository, (runId) => readDshRunUsages(runId, { dshHome: home, now: Date.now() }))
    // 两次调用：input 160 + 39（缓存读到/写入都算进整份提示），output 20+8，缓存命中 50+2。
    expect(latestPayload(sqlite.database).tokens).toEqual({ calls: 2, input: 199, output: 28, cached: 52 })
    sqlite.close()
  })

  it('默认装配（不注入 runUsagesOf）也走 DSH 会话日志写 tokens', () => {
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
      runThroughHandle(sqlite, repository, (runId) => readDshRunUsages(runId))
      expect(latestPayload(sqlite.database).tokens).toEqual({ calls: 2, input: 199, output: 28, cached: 52 })
    } finally {
      sqlite.close()
    }
  })
})
