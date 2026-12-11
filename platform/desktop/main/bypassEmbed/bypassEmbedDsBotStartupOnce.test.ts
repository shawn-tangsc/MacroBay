import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import { buildRosterRunInput } from './bypassEmbedDsBotRosterInputs'
import { computeSnapshot } from './bypassEmbedDsBotSnapshot'
import { readRosterFile, writeRosterFile, writeRosterMap as writeRosterMapForTest } from './bypassEmbedDsBotState'
import { buildRosterPlans } from './bypassEmbedDsBotRoster'
import {
  previewRoleReset,
  resetRoleSessionsNow,
  resetStartupGateForTest,
  runDsBotStartupOnce,
  type DsBotStartupOnceDeps
} from './bypassEmbedDsBotStartupOnce'

const SHARED = '共用写法段落'
const URL_WITH_TOKEN = 'http://127.0.0.1:5060/?token=t'

type Call = { endpoint: string; payload: Record<string, unknown> }

function workspace(): { root: string; dshHome: string } {
  const root = mkdtempSync(join(tmpdir(), 'startup-'))
  const dshHome = join(root, 'dsh-home')
  mkdirSync(join(dshHome, 'bot'), { recursive: true })
  return { root, dshHome }
}

function seedState(
  dshHome: string,
  bots: Array<{ id: string; name: string; instructions: string; avatarImage?: string; sectionId?: string; permission?: string; hidden?: boolean; model?: string }>,
  sections: Array<{ id: string; name: string }> = []
): void {
  const map: Record<string, unknown> = {}
  for (const bot of bots) {
    map[bot.id] = {
      id: bot.id,
      name: bot.name,
      instructions: bot.instructions,
      ...(bot.avatarImage === undefined ? {} : { avatar: { image: bot.avatarImage } }),
      ...(bot.sectionId === undefined ? {} : { sectionId: bot.sectionId }),
      ...(bot.permission === undefined ? {} : { permission: bot.permission }),
      ...(bot.hidden === true ? { hidden: true } : {}),
      ...(bot.model === undefined ? {} : { model: bot.model })
    }
  }
  writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({ bots: map, sections }), 'utf8')
}

function seedMap(root: string, map: Record<string, string>): void {
  writeFileSync(join(root, 'dsbot-roster.json'), JSON.stringify({ version: 1, bots: map }), 'utf8')
}

/** 把「已建齐」的花名册写进存档：名字、人设、头像都按当前预置，等于「没有任何待应用项」。 */
function seedCompleteRoster(input: { root: string; dshHome: string }): { bots: readonly ReturnType<typeof buildRosterPlans>[number][]; map: Record<string, string> } {
  const rosterInput = buildRosterRunInput({
    dshHome: input.dshHome,
    root: input.root,
    url: URL_WITH_TOKEN,
    sharedWriting: SHARED,
    fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch,
    sessionExists: () => true
  })
  // 分组也按当前计划写齐（2026-12-11）：否则「已建齐」的夹具在启动时会一直判「分组不对」。
  // 组 id 必须**全局唯一**：按名字取 hex 前缀时，「丑牛 · 事件监听台」与「丑牛 · 小弟」前两字相同 → 撞 id。
  const sectionIds = new Map<string, string>()
  const sectionIdOf = (name: string): string => {
    const known = sectionIds.get(name)
    if (known !== undefined) return known
    const id = `sec-${sectionIds.size}`
    sectionIds.set(name, id)
    return id
  }
  const sections: Array<{ id: string; name: string }> = []
  const bots: Array<{ id: string; name: string; instructions: string; avatarImage?: string; sectionId?: string; permission?: string; hidden?: boolean }> = rosterInput.plans.map((plan, index) => {
    const section = plan.section
    if (section !== undefined && !sections.some((entry) => entry.name === section)) {
      sections.push({ id: sectionIdOf(section), name: section })
    }
    return {
      id: `session-${plan.id}-${index}`,
      name: plan.name,
      instructions: plan.instructions,
      ...(plan.avatarImage === undefined ? {} : { avatarImage: plan.avatarImage }),
      ...(section === undefined ? {} : { sectionId: sectionIdOf(section) }),
      // 内置角色一律隐藏（与 BUILT_IN_BOT_NAMES 一致）；不写就会被每轮补一次 set-flags。
      hidden: true
    }
  })
  const map: Record<string, string> = {}
  rosterInput.plans.forEach((plan, index) => { map[plan.id] = bots[index]!.id })
  const channel = rosterInput.channelBot
  if (channel !== undefined) {
    bots.push({
      id: 'session-channel',
      name: channel.name,
      instructions: channel.instructions,
      // 权限档也是 roster 的待办之一（2026-12-11：clean 路径现在会真的跑 roster，
      // 夹具不带它就会看见一条 update-bot{permission:'read-only'}）。
      permission: 'read-only',
      ...(channel.avatarImage === undefined ? {} : { avatarImage: channel.avatarImage })
    })
  }
  seedState(input.dshHome, bots, sections)
  seedMap(input.root, map)
  // 同时写快照：否则每次都被当成「首启」，判不出「没变」。
  const roleInstructions: Record<string, string> = {}
  for (const plan of rosterInput.plans) roleInstructions[plan.id] = plan.instructions
  if (rosterInput.channelBot !== undefined) roleInstructions['channel-bot'] = rosterInput.channelBot.instructions
  if (rosterInput.chiefInstructions !== undefined) roleInstructions['chief'] = rosterInput.chiefInstructions
  const roleCapabilities: Record<string, string[]> = {}
  for (const roleId of Object.keys(roleInstructions)) {
    roleCapabilities[roleId] = roleId === 'channel-bot' ? ['ask-bot'] : []
  }
  const snapshot = computeSnapshot({ roleInstructions, roleCapabilities, toolCatalog: [] })
  const existing = readRosterFile(input.root)
  writeRosterFile(input.root, {
    ...(existing ?? {}),
    version: 1,
    bots: map,
    appliedInstructions: snapshot.instructions,
    appliedCapabilities: snapshot.capabilities,
    appliedToolCatalog: snapshot.toolCatalog
  })
  return { bots: rosterInput.plans, map }
}

function deps(input: { root: string; dshHome: string }, calls: Call[], events: string[] = []): DsBotStartupOnceDeps {
  return {
    url: URL_WITH_TOKEN,
    dshHome: input.dshHome,
    root: input.root,
    sharedWriting: SHARED,
    fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response('{}')
      const parsed = JSON.parse(String(init?.body)) as Call
      calls.push(parsed)
      if (parsed.endpoint === 'create-bot') {
        return new Response(JSON.stringify({ ok: true, value: { id: `session-new-${calls.length}` } }))
      }
      return new Response(JSON.stringify({ ok: true, value: {} }))
    }) as unknown as typeof fetch,
    sessionExists: () => true,
    sessionBytes: () => 1024,
    nowLabel: () => '2026-12-10 05:45 GMT+8',
    log: (event) => events.push(event),
    warn: (event) => events.push(event)
  }
}

beforeEach(() => { resetStartupGateForTest() })

describe('启动维护：只补缺，不重建（用户 2026-12-10）', () => {
  it('第二次启动、清单没有差异 → 一条 POST 都不发，记 roster.unchanged', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce(deps(ws, calls, events))

    expect(calls).toEqual([])
    expect(events).toContain('roster.unchanged')
    // 这条是用户的口径：重启不许删、不许重建。
    expect(calls.some((call) => call.endpoint === 'delete-bot')).toBe(false)
  })

  it('缺了一个角色 → 只 create 那一个，不删也不改别人', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    // 把子鼠删掉：只剩它缺失。
    const ratId = seeded.map['zodiac-rat']!
    seeded.map['zodiac-rat'] = ratId
    const state = JSON.parse(String(require('node:fs').readFileSync(join(ws.dshHome, 'bot', 'state.json'), 'utf8'))) as {
      bots: Record<string, { name: string }>
    }
    delete state.bots[ratId]
    writeFileSync(join(ws.dshHome, 'bot', 'state.json'), JSON.stringify(state), 'utf8')

    const calls: Call[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce(deps(ws, calls, eventsOf()))

    const creates = calls.filter((call) => call.endpoint === 'create-bot')
    expect(creates).toHaveLength(1)
    expect(creates[0]?.payload.name).toBe('子鼠 · 行情观察台')
    expect(calls.some((call) => call.endpoint === 'delete-bot')).toBe(false)
    expect(calls.some((call) => call.endpoint === 'update-bot')).toBe(false)
  })

  it('同进程只跑一次：第二次调用直接跳过', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const calls: Call[] = []
    const events: string[] = []
    const input = deps(ws, calls, events)
    await runDsBotStartupOnce(input)
    await runDsBotStartupOnce(input)

    expect(events).toContain('startup-skipped')
    expect(calls).toEqual([])
  })
})

function eventsOf(): string[] { return [] }

describe('启动自动应用（2026-12-10）：按改的东西决定要不要重置', () => {
  /** 把快照改一处，模拟「代码里改了东西、上次应用的是旧的」。 */
  const rewriteSnapshot = (root: string, patch: (snap: { instructions: Record<string, string>; capabilities: Record<string, string[]>; toolCatalog: string }) => void): void => {
    const file = readRosterFile(root)!
    const snap = {
      instructions: { ...(file.appliedInstructions ?? {}) },
      capabilities: { ...(file.appliedCapabilities ?? {}) },
      toolCatalog: file.appliedToolCatalog ?? ''
    }
    patch(snap)
    writeRosterFile(root, { ...file, appliedInstructions: snap.instructions, appliedCapabilities: snap.capabilities, appliedToolCatalog: snap.toolCatalog })
  }

  it('a 只改了一句人设 → 只写入，不重置（没有改名、没有新建）', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    rewriteSnapshot(ws.root, (snap) => { snap.instructions['zodiac-rat'] = 'old-hash' })
    // 快照说「上次应用的是旧的」= 代码里人设变了；那种情况下 bot 上那份也还是旧的。
    const statePath = join(ws.dshHome, 'bot', 'state.json')
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { bots: Record<string, { instructions?: string }> }
    state.bots[seeded.map['zodiac-rat']!] = { ...(state.bots[seeded.map['zodiac-rat']!] ?? {}), instructions: '旧人设' }
    writeFileSync(statePath, JSON.stringify(state), 'utf8')
    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce(deps(ws, calls, events))

    expect(events).toContain('roster.auto-applied')
    expect(events).not.toContain('roster.reset')
    // 应用 = 更新人设；不许出现改名（update-bot 带 name）或新建会话。
    expect(calls.filter((call) => call.endpoint === 'create-bot')).toEqual([])
    expect(calls.filter((call) => call.endpoint === 'update-bot' && call.payload.name !== undefined)).toEqual([])
    expect(calls.some((call) => call.endpoint === 'update-bot')).toBe(true)
  })

  it('b 工具清单变了 → 应用 + 重置那些角色，日志 before/after 不同', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    rewriteSnapshot(ws.root, (snap) => { snap.toolCatalog = 'old-catalog' })
    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce({ ...deps(ws, calls, events), toolCatalog: ['tool-a'] })

    expect(events).toContain('roster.auto-applied')
    expect(events).toContain('roster.reset')
    expect(calls.filter((call) => call.endpoint === 'create-bot').length).toBeGreaterThan(0)
  })

  it('c 什么都不改 → 一条 auto-applied / reset 都不出现', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce(deps(ws, calls, events))

    expect(events).not.toContain('roster.auto-applied')
    expect(events).not.toContain('roster.reset')
    expect(calls).toEqual([])
  })

  it('d0 快照没变也要对齐分组：四个写手的 section 不同 → 发 update-bot(section)', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    // 快照保持「已应用」状态（seedCompleteRoster 已写），只把一只写手的 section 写歪。
    const statePath = join(ws.dshHome, 'bot', 'state.json')
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
      bots: Record<string, { sectionId?: string }>
      sections?: Array<{ id: string; name: string }>
    }
    state.sections = [...(state.sections ?? []), { id: 'sec-own', name: '白鳞 · 选题' }]
    const bailinId = seeded.map['publish-writer-bailin']!
    state.bots[bailinId] = { ...(state.bots[bailinId] ?? {}), sectionId: 'sec-own' }
    writeFileSync(statePath, JSON.stringify(state), 'utf8')

    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce(deps(ws, calls, events))

    // 快照没变 → 仍然跑了 roster；分组不对 → 只发一条 update-bot 带 section。
    const sectionUpdates = calls.filter((call) => call.endpoint === 'update-bot' && typeof call.payload.section === 'string')
    expect(sectionUpdates).toHaveLength(1)
    expect(sectionUpdates[0]?.payload).toMatchObject({ id: bailinId, section: '巳蛇 · 新闻编辑部' })
    expect(events).toContain('roster.unchanged')
  })

  it('d 重置换了 bot id → 快照写回不许把新 id 覆盖回启动时读到的旧 map', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    const oldRat = seeded.map['zodiac-rat']!
    rewriteSnapshot(ws.root, (snap) => { snap.toolCatalog = 'old-catalog' })
    resetStartupGateForTest()
    await runDsBotStartupOnce({ ...deps(ws, [], []), toolCatalog: ['tool-a'] })

    // 这一轮 resetRoleSessionsNow 给子鼠新建了 session-new-*，onRosterMap 已把新 id 写进文件；
    // 快照那笔如果再写回 `rosterInput.rosterMap`（启动时读的旧 map），新 id 就丢了——
    // 下一轮又按名字回查、再来一遍「变了」，正是「地址还指旧 id」那一类病的源头。
    const file = readRosterFile(ws.root)!
    expect(file.bots?.['zodiac-rat']).toMatch(/^session-new-/)
    expect(file.bots?.['zodiac-rat']).not.toBe(oldRat)
  })

  it('孤儿写入会抹快照：writeRosterMap 必须保留快照字段', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const before = readRosterFile(ws.root)!
    writeRosterMapForTest(ws.root, { ...before.bots, 'zodiac-rat': 'session-moved' })
    const after = readRosterFile(ws.root)!
    expect(after.appliedInstructions).toEqual(before.appliedInstructions)
    expect(after.appliedToolCatalog).toBe(before.appliedToolCatalog)
  })
})

describe('映射自愈与不可恢复的自动重置（2026-12-10）', () => {
  it('映射指向已删的 bot、但同名那只还在 → 指回去，不新建', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    // 模拟「外部删了 bot 又建了一只同名，映射还指着旧 id」。
    const file = readRosterFile(ws.root)!
    const moved = { ...file.bots, 'zodiac-rat': 'session-deleted-long-ago' }
    writeRosterFile(ws.root, { ...file, bots: moved })
    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce(deps(ws, calls, events))

    expect(events).toContain('roster.map-healed')
    const after = readRosterFile(ws.root)!
    expect(after.bots['zodiac-rat']).toBe(seeded.map['zodiac-rat'])
    // 自愈只改映射：不建、不删。
    expect(calls.filter((call) => call.endpoint === 'create-bot')).toEqual([])
    expect(calls.filter((call) => call.endpoint === 'delete-bot')).toEqual([])
  })

  it('自动重置前先记 roster.reset-plan（要删哪几只、各多大），日志在删除之前', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const file = readRosterFile(ws.root)!
    writeRosterFile(ws.root, { ...file, appliedToolCatalog: 'old-catalog' })
    const calls: Call[] = []
    const events: string[] = []
    resetStartupGateForTest()
    await runDsBotStartupOnce({ ...deps(ws, calls, events), toolCatalog: ['tool-a'] })

    const plan = events.indexOf('roster.reset-plan')
    const reset = events.indexOf('roster.reset')
    expect(plan).toBeGreaterThan(-1)
    expect(reset).toBeGreaterThan(plan)
    expect(calls.filter((call) => call.endpoint === 'delete-bot').length).toBeGreaterThan(0)
  })
})

describe('手动「重置一个角色」= 改名 + 新建，一只都不删', () => {
  const NOW = '2026-12-10 05:45 GMT+8'

  it('预览给出这一只的历史大小（重置后它仍留在改名的那只上）', () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const preview = previewRoleReset(deps(ws, []), 'zodiac-rat')

    expect(preview?.name).toBe('子鼠 · 行情观察台')
    expect(preview?.sessionBytes).toBe(1024)
  })

  it('这只上有在飞的 ask_bot → 拒绝重置（一条请求都不发）', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    const calls: Call[] = []
    const events: string[] = []
    const outcome = await resetRoleSessionsNow(
      { ...deps(ws, calls, events), inFlightAskBot: (botId) => botId === seeded.map['zodiac-rat'] },
      'zodiac-rat',
      () => NOW
    )

    expect(outcome.failure?.kind).toBe('ask-bot-in-flight')
    // 不是 work，cancel-work 也停不掉它；改名/新建一条都不许发。
    expect(calls).toEqual([])
    expect(events).toContain('role-reset-aborted')
  })

  it('别的角色有在飞活不影响这一只', async () => {
    const ws = workspace()
    seedCompleteRoster(ws)
    const calls: Call[] = []
    const outcome = await resetRoleSessionsNow(
      { ...deps(ws, calls), inFlightAskBot: () => false },
      'zodiac-rat',
      () => NOW
    )

    expect(outcome.failure).toBeUndefined()
    expect(calls.filter((call) => call.endpoint === 'delete-bot')).toHaveLength(1)
    expect(calls.filter((call) => call.endpoint === 'create-bot')).toHaveLength(1)
  })

  it('重置继承读者改过的模型：新那一只沿用旧的 model，不被预置覆盖', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    const statePath = join(ws.dshHome, 'bot', 'state.json')
    const state = JSON.parse(String(readFileSync(statePath, 'utf8'))) as {
      bots: Record<string, { model?: string }>
    }
    const oldRatId = seeded.map['zodiac-rat']!
    state.bots[oldRatId] = { ...state.bots[oldRatId], model: 'reader-picked/model-x' }
    writeFileSync(statePath, JSON.stringify(state), 'utf8')

    const calls: Call[] = []
    const outcome = await resetRoleSessionsNow(deps(ws, calls), 'zodiac-rat', () => NOW)
    expect(outcome.failure).toBeUndefined()

    const creates = calls.filter((call) => call.endpoint === 'create-bot')
    expect(creates).toHaveLength(1)
    // 用户 2026-12-12：重置清的是会话，不是配置 —— 读者设过的模型必须跟到新那一只。
    expect(creates[0]?.payload.model).toBe('reader-picked/model-x')
  })

  it('只动这一只：删掉旧 id、同名新建一只，其余映射逐个不变', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    const oldRatId = seeded.map['zodiac-rat']!
    const calls: Call[] = []
    const events: string[] = []
    const outcome = await resetRoleSessionsNow(deps(ws, calls, events), 'zodiac-rat', () => NOW)

    // 用户 2026-12-10 改口：不留副本 → 必须删掉旧 id，再同名新建。
    const deletes = calls.filter((call) => call.endpoint === 'delete-bot')
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.payload).toEqual({ id: oldRatId })

    const creates = calls.filter((call) => call.endpoint === 'create-bot')
    expect(creates).toHaveLength(1)
    expect(creates[0]?.payload.name).toBe('子鼠 · 行情观察台')
    expect(creates[0]?.payload.instructions).toBe(
      buildRosterPlans({ sharedWriting: SHARED }).find((plan) => plan.id === 'zodiac-rat')?.instructions
    )

    expect(outcome.createdBotId).toBeTruthy()
    expect(events).toContain('role-deleted')
    expect(events).toContain('role-created')

    // 其余 11 个角色的映射一个都不许变。
    const after = JSON.parse(String(readFileSync(join(ws.root, 'dsbot-roster.json'), 'utf8'))) as { bots: Record<string, string> }
    for (const [roleId, botId] of Object.entries(seeded.map)) {
      if (roleId === 'zodiac-rat') continue
      expect(after.bots[roleId]).toBe(botId)
    }
    expect(after.bots['zodiac-rat']).not.toBe(oldRatId)
  })

  it('只删这个名字下的那一只，不删别的角色', async () => {
    const ws = workspace()
    const seeded = seedCompleteRoster(ws)
    const oldRatId = seeded.map['zodiac-rat']!
    const calls: Call[] = []
    await resetRoleSessionsNow(deps(ws, calls), 'zodiac-rat', () => NOW)

    const deletedIds = calls.filter((call) => call.endpoint === 'delete-bot').map((call) => call.payload.id)
    expect(deletedIds).toEqual([oldRatId])
  })

})
