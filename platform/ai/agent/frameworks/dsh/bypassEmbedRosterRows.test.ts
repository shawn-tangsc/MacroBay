import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createBypassRosterIpcApi, isRosterReconciling, markRosterReconciled } from './bypassEmbedRosterApi.ts'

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
    ensureUrl: async () => null
  })
}

describe('重建配置与「还没对账」窗口（2026-12-11）', () => {
  it('坏文件也能重建：走 rebuildRosterConfig（原子写），写出来可解析、零 delete、零网络', async () => {
    const base = mkdtempSync(join(tmpdir(), 'roster-rebuild-'))
    const home = join(base, 'dsh-home')
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
      bots: {
        'session-channel': { id: 'session-channel', name: '祖师爷', instructions: 'x' },
        'session-rat': { id: 'session-rat', name: '子鼠 · 行情观察台', instructions: 'x' }
      }
    }))
    // 半截 JSON：读不出来。重建必须能从这份坏文件里爬出来，写出一份可解析的。
    writeFileSync(join(base, 'dsbot-roster.json'), '{"version":1,"bots":{')
    cleanup.push(() => rmSync(base, { recursive: true, force: true }))
    const api = createBypassRosterIpcApi({
      dshHome: home, root: base, sharedWriting: '共用写法', chiefAvatar: () => undefined,
        ensureUrl: async () => { throw new Error('重建配置不许联网拉起子进程') }
    })
    const result = await api.rebuildConfig()
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected ok')
    expect(result.roles).toBeGreaterThanOrEqual(2)
    const written = JSON.parse(readFileSync(join(base, 'dsbot-roster.json'), 'utf8')) as {
      version: number; bots: Record<string, string>; appliedToolCatalog?: string
    }
    expect(written.bots['channel-bot']).toBe('session-channel')
    expect(written.bots['zodiac-rat']).toBe('session-rat')
    // 坏文件读不出来 → 写出的是一份干净配置（未知字段本来就不存在，不许假装保留）。
    expect(written.version).toBe(1)
  })

  it('文件不存在分两种：有 bot → roster-missing；一个 bot 都没有 → 正常首启不报错', () => {
    // a 有 bot、没有 roster 文件：映射丢了、角色还在 → 要给出路
    const withBots = mkdtempSync(join(tmpdir(), 'roster-missing-a-'))
    const homeA = join(withBots, 'dsh-home')
    mkdirSync(join(homeA, 'bot'), { recursive: true })
    writeFileSync(join(homeA, 'bot', 'state.json'), JSON.stringify({
      bots: { 'session-channel': { id: 'session-channel', name: '祖师爷', instructions: 'x' } }
    }))
    cleanup.push(() => rmSync(withBots, { recursive: true, force: true }))
    const apiA = createBypassRosterIpcApi({
      dshHome: homeA, root: withBots, sharedWriting: '共用写法', chiefAvatar: () => undefined,
      ensureUrl: async () => null
    })
    expect(apiA.list().failure?.kind).toBe('roster-missing')

    // b 全新目录：没有 bot、也没有文件 → 正常首启，不出错误态（重建按钮在这里没有意义）
    const fresh = mkdtempSync(join(tmpdir(), 'roster-missing-b-'))
    cleanup.push(() => rmSync(fresh, { recursive: true, force: true }))
    const apiB = createBypassRosterIpcApi({
      dshHome: join(fresh, 'dsh-home'), root: fresh, sharedWriting: '共用写法',
      chiefAvatar: () => undefined, ensureUrl: async () => null
    })
    expect(apiB.list().failure).toBeUndefined()
  })

  it('配置读不出来 → failure.kind=roster-unavailable 且 reconciling=true；恢复后要等对账完成才 false', () => {
    const base = mkdtempSync(join(tmpdir(), 'roster-unavail-'))
    // 半截 JSON：读不出来
    writeFileSync(join(base, 'dsbot-roster.json'), '{"version":1,"bots":{')
    cleanup.push(() => rmSync(base, { recursive: true, force: true }))
    const api = createBypassRosterIpcApi({
      dshHome: join(base, 'dsh-home'), root: base, sharedWriting: '共用写法',
      chiefAvatar: () => undefined, ensureUrl: async () => null
    })
    const broken = api.list()
    expect(broken.failure?.kind).toBe('roster-unavailable')
    expect(broken.reconciling).toBe(true)

    // 文件修好：列表能读，但**对账还没做**，reconciling 仍为 true（不许因为「这次读成功」就放开重置）。
    writeFileSync(join(base, 'dsbot-roster.json'), JSON.stringify({ version: 1, bots: {} }))
    expect(api.list().reconciling).toBe(true)
    expect(isRosterReconciling()).toBe(true)

    // 启动链对账完成 → 自己变 false，读者不用刷新、也不用再点应用。
    markRosterReconciled()
    const after = api.list()
    expect(after.failure).toBeUndefined()
    expect(after.reconciling).toBe(false)
  })
})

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

  it('平台角色的会话大小：读不到是 undefined（界面写未知），不是 0', () => {
    // 「没有」和「拿不到」两种状态（基础规范第 2 条）：会话目录不存在/读不出来时，
    // sessionBytes 必须留空，写成 0 会让界面把「读不到」画成「确实没有」。
    const rows = apiWith([
      { id: 'session-channel', name: '祖师爷' },
      { id: 'session-chief', name: '小道童一卦' }
    ]).list().rows.filter((row) => row.group === 'platform')
    expect(rows.map((row) => [row.roleId, row.sessionBytes])).toEqual([
      ['channel-bot', undefined],
      ['chief', undefined]
    ])
  })
})
