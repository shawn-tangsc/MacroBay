import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createAgentPlatformDatabase } from '../db/createAgentPlatformDatabase'
import {
  AiTokenUsageRejected,
  aiTokenUsageTableExists,
  listAiTokenUsage,
  recordAiTokenUsage,
  summarizeAiTokenUsage,
  type AiTokenUsageInput
} from './aiTokenUsage'

/**
 * `ai_token_usage` 的判据（殿稿 §14.3）。三态分开是这张表唯一不能错的地方：
 * **`absent` 记成 0，事后在成本报表里与「真的用了 0」分不开**——那是第二真相。
 */
function database(): { db: ReturnType<typeof createAgentPlatformDatabase>; dispose: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'ai-token-usage-'))
  const db = createAgentPlatformDatabase(join(dir, 'agents.sqlite'))
  return { db, dispose: () => { db.connection.close(); rmSync(dir, { recursive: true, force: true }) } }
}

function usage(overrides: Partial<AiTokenUsageInput> = {}): AiTokenUsageInput {
  return {
    id: 'usage-1',
    at: '2026-12-10T02:00:00.000Z',
    unit: 'agent-turn',
    taskKind: 'channel-reply',
    providerId: 'deepseek',
    modelId: 'deepseek-chat',
    usage: { state: 'ok', reportedBy: 'dsbot-usage', totalTokens: 1_200, promptTokens: 1_000, completionTokens: 200 },
    ...overrides
  }
}

describe('ai_token_usage 写入口', () => {
  it('ok / absent / failed 三态各写一行，absent 与 failed 的 token 列必须是 NULL 而不是 0', () => {
    const { db, dispose } = database()
    try {
      expect(recordAiTokenUsage(db, usage())).toEqual({ state: 'inserted' })
      expect(recordAiTokenUsage(db, usage({
        id: 'usage-2', at: '2026-12-10T03:00:00.000Z',
        usage: { state: 'absent', reason: 'provider-omitted' }
      }))).toEqual({ state: 'inserted' })
      expect(recordAiTokenUsage(db, usage({
        id: 'usage-3', at: '2026-12-10T04:00:00.000Z',
        usage: { state: 'failed', reason: 'usage-read-error' }
      }))).toEqual({ state: 'inserted' })

      const rows = db.connection.prepare(`select id, usage_state, prompt_tokens, completion_tokens, total_tokens,
          cached_tokens, usage_reason, reported_by from ai_token_usage order by id`).all() as Array<Record<string, unknown>>
      expect(rows).toHaveLength(3)
      for (const row of rows.slice(1)) {
        // 「拿不到」不是「用了 0」：这四个列必须都是 NULL。
        expect(row.prompt_tokens).toBeNull()
        expect(row.completion_tokens).toBeNull()
        expect(row.total_tokens).toBeNull()
        expect(row.cached_tokens).toBeNull()
        expect(typeof row.usage_reason).toBe('string')
      }
      expect(rows[0]).toMatchObject({ usage_state: 'ok', total_tokens: 1200, reported_by: 'dsbot-usage' })
    } finally {
      dispose()
    }
  })

  it('同一个 id 再写一次是 duplicate，不新增行、不改已有行（重试不多记账）', () => {
    const { db, dispose } = database()
    try {
      expect(recordAiTokenUsage(db, usage())).toEqual({ state: 'inserted' })
      expect(recordAiTokenUsage(db, usage({
        usage: { state: 'ok', reportedBy: 'provider', totalTokens: 99 }
      }))).toEqual({ state: 'duplicate' })
      const rows = db.connection.prepare('select total_tokens, reported_by from ai_token_usage').all()
      expect(rows).toEqual([{ total_tokens: 1200, reported_by: 'dsbot-usage' }])
    } finally {
      dispose()
    }
  })

  it('三态写错在写口就拒：absent 带 token、ok 缺 total、unit/task_kind 不在闭集、时间不是 ISO', () => {
    const { db, dispose } = database()
    try {
      expect(() => recordAiTokenUsage(db, usage({
        usage: { state: 'ok', reportedBy: 'provider' } as never
      }))).toThrowError(AiTokenUsageRejected)
      expect(() => recordAiTokenUsage(db, usage({ unit: 'call' as never })))
        .toThrowError(/invalid-unit/)
      expect(() => recordAiTokenUsage(db, usage({ taskKind: 'channel' as never })))
        .toThrowError(/invalid-task-kind/)
      expect(() => recordAiTokenUsage(db, usage({ at: 'yesterday' })))
        .toThrowError(/invalid-time/)
      expect(() => recordAiTokenUsage(db, usage({
        usage: { state: 'absent', reason: '' } as never
      }))).toThrowError(/invalid-usage-reason/)
      // 一行都没写进去。
      expect(db.connection.prepare('select count(*) n from ai_token_usage').get()).toEqual({ n: 0 })
    } finally {
      dispose()
    }
  })

  it('汇总只把 ok 行的 token 相加，absent/failed 各自计数（不并成一个数）', () => {
    const { db, dispose } = database()
    try {
      recordAiTokenUsage(db, usage())
      recordAiTokenUsage(db, usage({ id: 'usage-2', usage: { state: 'absent', reason: 'provider-omitted' } }))
      recordAiTokenUsage(db, usage({ id: 'usage-3', usage: { state: 'failed', reason: 'usage-read-error' } }))
      recordAiTokenUsage(db, usage({ id: 'usage-4', at: '2026-12-09T00:00:00.000Z' }))

      const today = summarizeAiTokenUsage(db, { from: '2026-12-10T00:00:00.000Z' })
      expect(today).toEqual({ calls: 3, totalTokens: 1_200, absent: 1, failed: 1 })
      expect(listAiTokenUsage(db, { from: '2026-12-01T00:00:00.000Z' }).map((row) => row.id))
        .toEqual(['usage-4', 'usage-1', 'usage-2', 'usage-3'])
    } finally {
      dispose()
    }
  })

  it('读侧判据：表在不在能分开报（老库没跑过 0056 ≠ 账是 0）', () => {
    const { db, dispose } = database()
    try {
      expect(aiTokenUsageTableExists(db.connection)).toBe(true)
      db.connection.exec('drop table ai_token_usage')
      expect(aiTokenUsageTableExists(db.connection)).toBe(false)
    } finally {
      dispose()
    }
  })
})
