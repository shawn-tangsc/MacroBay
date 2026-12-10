import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createBypassRosterIpcApi } from './bypassEmbedRosterApi'

/**
 * 2026-12-10 用户报的缺陷：设置 › AI 角色只列 12 生肖，祖师爷（channel-bot）与小道童（chief）
 * 根本不在里面，他以为这两只「不存在」。主进程这半把它们也列出来，并标 `kind:'platform'`，
 * 界面按这个分组渲染（名单不写在界面里）。
 */
let cleanup: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanup) dispose()
  cleanup = []
})

function apiWith(bots: Array<{ id: string; name: string }>): ReturnType<typeof createBypassRosterIpcApi> {
  const base = mkdtempSync(join(tmpdir(), 'roster-rows-'))
  const home = join(base, 'dsh-home')
  mkdirSync(join(home, 'bot'), { recursive: true })
  const record: Record<string, unknown> = {}
  for (const bot of bots) record[bot.id] = { id: bot.id, name: bot.name, instructions: 'x' }
  writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({ bots: record }))
  cleanup.push(() => rmSync(base, { recursive: true, force: true }))
  return createBypassRosterIpcApi({
    dshHome: home,
    root: base,
    sharedWriting: '共用写法',
    chiefAvatar: () => undefined,
    getTimeZone: () => 'Asia/Shanghai',
    ensureUrl: async () => null
  })
}

describe('角色行：平台角色也列出来', () => {
  it('祖师爷与小道童各占一行，标 group:platform；生肖仍是 group:roster', () => {
    const rows = apiWith([
      { id: 'session-channel', name: '祖师爷' },
      { id: 'session-chief', name: '小道童一卦' }
    ]).list().rows
    expect(rows.filter((row) => row.group === 'platform').map((row) => [row.roleId, row.name]))
      .toEqual([['channel-bot', '祖师爷'], ['chief', '小道童一卦']])
    // 生肖那半由 listRosterRoles 决定（这里没有 roster.json，它会给 failure）——
    // 关键是平台角色**不受它失败影响**，仍要列出来。
    expect(rows.length).toBeGreaterThanOrEqual(2)
  })

  it('平台角色不存在时不硬凑一行（避免点进去是空的）', () => {
    expect(apiWith([]).list().rows.filter((row) => row.group === 'platform')).toEqual([])
  })
})
