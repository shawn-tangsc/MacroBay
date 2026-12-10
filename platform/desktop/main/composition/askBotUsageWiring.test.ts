import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { AgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'
import { createAgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'
import { recordAskBotUsage } from './askBotUsage'

/**
 * `ask_bot` 记账（迁移 0056 的写侧接线）。四条判据都是「账本不许说谎」的不同面：
 * ok 记真数、absent 不记 0、同一单不重复记、记账失败不影响工具返回。
 */
const NOW = new Date('2026-12-10T09:00:00.000Z').getTime()

let cleanup: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanup) dispose()
  cleanup = []
})

function database(): AgentPlatformDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'ask-bot-usage-'))
  const db = createAgentPlatformDatabase(join(dir, 'agents.sqlite'))
  cleanup.push(() => {
    db.connection.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return db
}

function entry(overrides: Partial<Parameters<typeof recordAskBotUsage>[0]['entry']> = {}) {
  return {
    taskKind: 'channel-reply' as const,
    requestKey: 'ask-1',
    callerBotId: 'chief-bot',
    targetBotId: 'snake-bot',
    goal: '写一条帖子',
    at: NOW,
    usage: 1_500,
    ...overrides
  }
}

const rowsOf = (db: AgentPlatformDatabase): Array<Record<string, unknown>> =>
  db.connection.prepare(`select id, unit, task_kind, bot_id, task_id, trace_id, provider_id, model_id,
      total_tokens, prompt_tokens, completion_tokens, usage_state, usage_reason, reported_by
    from ai_token_usage order by id`).all() as Array<Record<string, unknown>>

describe('ask_bot 记账落进 ai_token_usage', () => {
  it('ok：一行 agent-turn / channel-reply，id 与 task_id 都是 requestKey，provider/model 按目标 bot 的模型拆', () => {
    const db = database()
    const log = [] as Array<{ event: string; fields?: Record<string, unknown> }>
    recordAskBotUsage({
      database: db,
      bots: [{ id: 'snake-bot', model: 'deepseek-official/deepseek-flash' }],
      entry: entry(),
      log: (event, fields) => log.push({ event, fields })
    })

    expect(rowsOf(db)).toEqual([{
      id: 'ask-1', unit: 'agent-turn', task_kind: 'channel-reply', bot_id: 'snake-bot',
      task_id: 'ask-1', trace_id: 'ask-1', provider_id: 'deepseek-official', model_id: 'deepseek-flash',
      total_tokens: 1500, prompt_tokens: null, completion_tokens: null,
      usage_state: 'ok', usage_reason: null, reported_by: 'dsbot-usage'
    }])
    // 每成功记一行，留一行账：identitySource 区分「per-bot 令牌」与合并后的「共享 MCP」。
    expect(log).toEqual([{ event: 'ask-bot-usage-recorded', fields: { requestKey: 'ask-1', identitySource: 'peer-token' } }])
  })

  it('absent：拿不到用量不记 0——四个 token 列全 NULL，原因写进 usage_reason', () => {
    const db = database()
    recordAskBotUsage({
      database: db, bots: [], entry: entry({ requestKey: 'ask-2', usage: 'absent' }), log: () => undefined
    })

    const [row] = rowsOf(db)
    expect(row).toMatchObject({
      id: 'ask-2', usage_state: 'absent', usage_reason: 'runtime-omits-usage',
      total_tokens: null, prompt_tokens: null, completion_tokens: null,
      // 不知道目标模型时记 unknown，绝不编一个 provider。
      provider_id: 'unknown', model_id: 'unknown'
    })
  })

  it('同一 requestKey 第二次写返回 duplicate：不新增行，日志留一条（重试不多记账）', () => {
    const db = database()
    const log = [] as Array<{ event: string; fields?: Record<string, unknown> }>
    recordAskBotUsage({ database: db, bots: [], entry: entry(), log: () => undefined })
    recordAskBotUsage({ database: db, bots: [], entry: entry({ usage: 99 }), log: (event, fields) => log.push({ event, fields }) })

    expect(rowsOf(db)).toHaveLength(1)
    expect(rowsOf(db)[0]).toMatchObject({ total_tokens: 1500 })
    // 第二次命中 duplicate：只留这一行（第一次那行没进这个收集器），行数不涨。
    expect(log).toEqual([
      { event: 'ask-bot-usage-duplicate', fields: { requestKey: 'ask-1', identitySource: 'peer-token' } }
    ])
  })

  it('记账抛错只留日志、不往外抛：工具已经把结果交回去了，不能被一行账拖死', () => {
    const broken = {
      connection: {
        prepare: () => {
          throw new Error('database is locked')
        }
      }
    } as unknown as AgentPlatformDatabase
    const log = [] as Array<{ event: string; fields?: Record<string, unknown> }>

    expect(() => recordAskBotUsage({ database: broken, bots: [], entry: entry(), log: (event, fields) => log.push({ event, fields }) }))
      .not.toThrow()
    expect(log).toEqual([{
      event: 'ask-bot-usage-failed',
      fields: { requestKey: 'ask-1', identitySource: 'peer-token', code: 'database is locked' }
    }])
  })

  it('合并后没有调用者身份：actor_key 记 null、日志标 identitySource=mcp-shared（不从名字/时间反推）', () => {
    const db = database()
    const log: Array<{ event: string; fields?: Record<string, unknown> }> = []
    recordAskBotUsage({
      database: db,
      bots: [],
      entry: entry({ requestKey: 'ask-shared', callerBotId: '' }),
      log: (event, fields) => log.push({ event, fields })
    })
    const row = db.connection.prepare("select actor_key from ai_token_usage where id = 'ask-shared'").get() as { actor_key: string | null }
    expect(row.actor_key).toBeNull()
    expect(log).toEqual([{ event: 'ask-bot-usage-recorded', fields: { requestKey: 'ask-shared', identitySource: 'mcp-shared' } }])
  })

  it('没有库句柄时只记 skipped，不假装记过', () => {
    const log = [] as Array<{ event: string; fields?: Record<string, unknown> }>
    recordAskBotUsage({ database: undefined, bots: [], entry: entry(), log: (event, fields) => log.push({ event, fields }) })
    expect(log).toEqual([{
      event: 'ask-bot-usage-skipped',
      fields: { requestKey: 'ask-1', reason: 'no-database', identitySource: 'peer-token' }
    }])
  })
})
