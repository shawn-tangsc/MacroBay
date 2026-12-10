import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { actorKeyOfBotName, currentRoleNameOf, writeAskBotWorkLog } from './askBotWorkLogSink'

/**
 * `ask_bot` 记录写入（产品侧，§13.3）：过程与成稿**原样**进 `mi_work_log`，一行一次 ask。
 *
 * 守四件：字段逐字透传（不解析子字段）、同一 requestKey 只落一行、名字映射不到不猜、无成稿记 failed。
 */
afterEach(() => { vi.restoreAllMocks() })

function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStore(database) }
}

function rows(database: DatabaseSync): readonly Record<string, unknown>[] {
  return database.prepare('select * from mi_work_log order by seq').all() as Record<string, unknown>[]
}

const entry = (overrides: Partial<Parameters<typeof writeAskBotWorkLog>[1]> = {}) => ({
  kind: 'post' as const,
  processText: 'publish-angle 先判\n传导判断（C1–C6）',
  deliverable: '标题\n\n正文第一段。',
  botName: '巳蛇 · 审稿发帖',
  requestKey: 'liuyao-post-1',
  at: Date.parse('2026-12-10T05:00:00.000Z'),
  ...overrides
})

describe('ask_bot 记录写入', () => {
  it('过程与成稿逐字落进 payload，status 按有没有成稿', () => {
    const { database, workLog } = seeded()
    expect(writeAskBotWorkLog(workLog, entry())).toBe('written')

    const [row] = rows(database)
    expect(row!.work_key).toBe('askbot:liuyao-post-1')
    expect(row!.actor_key).toBe('zodiac-snake')
    expect(row!.status).toBe('succeeded')
    const payload = JSON.parse(String(row!.payload_json))
    expect(payload.processText).toBe('publish-angle 先判\n传导判断（C1–C6）')
    expect(payload.deliverable).toBe('标题\n\n正文第一段。')
  })

  it('同一 requestKey 重复到达返回 duplicate，只落一行', () => {
    const { database, workLog } = seeded()
    expect(writeAskBotWorkLog(workLog, entry())).toBe('written')
    expect(writeAskBotWorkLog(workLog, entry())).toBe('duplicate')
    expect(rows(database)).toHaveLength(1)
  })

  it('没有成稿：status=failed，过程照样进记录', () => {
    const { database, workLog } = seeded()
    writeAskBotWorkLog(workLog, entry({ deliverable: '  ' }))
    expect(rows(database)[0]!.status).toBe('failed')
  })

  it('名字映射不到就不猜：整条跳过并留具名日志', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { database, workLog } = seeded()
    expect(writeAskBotWorkLog(workLog, entry({ botName: '不存在的角色 · 行当' }))).toBe('unmapped')
    expect(rows(database)).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith('askbot-record-actor-unmapped', expect.objectContaining({ botName: '不存在的角色 · 行当' }))
  })

  it('改名副本能映射回角色；署名用当前名（不带时刻）', () => {
    expect(actorKeyOfBotName('巳蛇 · 05:42')).toBe('zodiac-snake')
    expect(currentRoleNameOf('巳蛇 · 05:42')).toBe('巳蛇')
  })
})
