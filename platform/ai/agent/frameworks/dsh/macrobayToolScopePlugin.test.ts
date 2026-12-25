import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

type FakeAgent = {
  id: string
  session: { id: string }
  ctx: { tools: { restrict: (filter: { deny?: string[] }) => () => void } }
}
type RestrictCalls = Array<{ deny?: string[] }>
type Handler = (...args: unknown[]) => unknown

const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-tool-scope-plugin-'))
  tempDirs.push(dir)
  return dir
}
const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  delete process.env.MACROBAY_TOOL_SCOPE
})

const makeAgent = (id: string, calls: RestrictCalls, fail = false): FakeAgent => ({
  id,
  session: { id },
  ctx: {
    tools: {
      restrict: (filter) => {
        calls.push(filter)
        if (fail) throw new Error('restrict-failed-for-test')
        return () => undefined
      }
    }
  }
})

const fixture = () => {
  const dir = root()
  const dshHome = join(dir, 'dsh-home')
  mkdirSync(join(dshHome, 'bot'), { recursive: true })
  mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
  const appLogFile = join(dir, 'app.log')
  writeFileSync(appLogFile, '')
  writeFileSync(join(dir, 'dsbot-roster.json'), JSON.stringify({
    version: 1,
    bots: { 'zodiac-snake': 'bot-snake', 'zodiac-rat': 'bot-rat' }
  }))
  writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({
    mainBotIds: ['bot-chief'],
    bots: {
      'bot-chief': { id: 'bot-chief', name: '小道童一卦', sessionId: 's-chief-now', segments: [] },
      'bot-snake': { id: 'bot-snake', name: '巳蛇 · 新闻编辑部', sessionId: 's-snake-now', segments: [{ sessionId: 's-snake-old' }] },
      'bot-rat': { id: 'bot-rat', name: '子鼠 · 行情观察台', sessionId: 's-rat-now', segments: [] },
      'bot-channel': { id: 'bot-channel', name: '祖师爷', sessionId: 's-channel-now', segments: [] },
      'bot-selfcheck': { id: 'bot-selfcheck', name: '自检·系统', sessionId: 's-selfcheck', segments: [] }
    },
    rooms: {
      'room-1': {
        id: 's-room-own',
        sessionId: 's-room-own',
        parts: [{ sessionId: 's-room-old' }],
        sessions: { 'bot-snake': 's-snake-group-now' },
        segments: { 'bot-snake': [{ sessionId: 's-snake-group-old' }] }
      }
    }
  }))
  const policyFile = join(dshHome, 'profiles', 'web', 'macrobay-tool-scope.json')
  writeFileSync(policyFile, JSON.stringify({
    version: 1,
    roles: {
      'zodiac-snake': {
        keep: ['skill', 'delegate_work', 'open_canvas', 'group_relay', 'read', 'mcp__macrobay__ask_bot'],
        deny: ['mcp__macrobay__get_news_material', 'request_secret', 'web_fetch', 'run_code']
      },
      chief: { keep: ['skill'], deny: ['request_secret'] },
      'channel-bot': { keep: ['skill'], deny: ['request_secret'] },
      'group-relay': { keep: ['group_relay'], deny: ['skill', 'request_secret'] }
    }
  }))
  return { dir, dshHome, policyFile, appLogFile }
}

const makeCtx = (agents: readonly FakeAgent[] = []) => {
  const handlers = new Map<string, Handler[]>()
  const guards: Handler[] = []
  const ctx = {
    on: (event: string, handler: Handler) => {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
    },
    tools: { guard: (handler: Handler) => guards.push(handler) },
    get: (name: string) => (name === 'agents' ? { list: () => agents } : undefined),
    logger: { info: () => undefined, warn: () => undefined }
  }
  const fire = async (event: string, ...args: unknown[]): Promise<unknown> => {
    let result: unknown
    for (const handler of handlers.get(event) ?? []) result = await handler(...args)
    return result
  }
  return { ctx, handlers, guards, fire }
}

const loadPlugin = async () => {
  const moduleUrl = new URL('./macrobayToolScopePlugin.mjs', import.meta.url).href
  return await import(moduleUrl) as { apply: (ctx: unknown, config?: Record<string, unknown>) => void }
}
const configOf = (f: ReturnType<typeof fixture>) => ({
  dshHome: f.dshHome,
  policyFile: f.policyFile,
  appLogFile: f.appLogFile,
  chiefName: '小道童一卦',
  channelBotName: '祖师爷'
})

describe('剪固定前缀 G4：profile 插件三层收窄', () => {
  it('agent/created 只 restrict 一次；换段 / 群会话 / 房间 relay 都按动态映射命中；未映射会话不碰', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire } = makeCtx()
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', calls)
    await fire('agent/created', { agent: snake })
    await fire('agent/created', { agent: snake })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.deny).not.toContain('run_code')
    expect(calls[0]?.deny).toContain('request_secret')
    expect(calls[0]?.deny).toContain('mcp__macrobay__get_news_material')

    for (const sessionId of ['s-snake-old', 's-snake-group-now', 's-snake-group-old']) {
      await fire('agent/created', { agent: makeAgent(sessionId, calls) })
    }
    expect(calls).toHaveLength(4)
    await fire('agent/created', { agent: makeAgent('s-room-own', calls) })
    expect(calls).toHaveLength(5)
    expect(calls[4]?.deny).toContain('skill')
    await fire('agent/created', { agent: makeAgent('s-selfcheck', calls) })
    await fire('agent/created', { agent: makeAgent('s-user-direct', calls) })
    expect(calls).toHaveLength(5)
  })

  it('加载时对 ctx.agents.list() 的既有 live agent 应用一次', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const existing = [makeAgent('s-snake-now', calls), makeAgent('s-selfcheck', calls)]
    const { ctx } = makeCtx(existing)
    plugin.apply(ctx, configOf(f))
    expect(calls).toHaveLength(1)
  })

  it('assembled.tools / tool:* sections 白名单过滤：DS Bot 自有作用域工具（open_canvas/request_secret）也挡；未映射原样', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire } = makeCtx()
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', calls)
    await fire('agent/created', { agent: snake })
    const assembled = {
      tools: [
        { name: 'skill' },
        { name: 'delegate_work' },
        { name: 'open_canvas' },
        { name: 'request_secret' },
        { name: 'mcp__macrobay__ask_bot' },
        { name: 'mcp__macrobay__get_news_material' }
      ],
      sections: [
        { name: 'tool:open_canvas' },
        { name: 'tool:request_secret' },
        { name: 'persona' }
      ]
    }
    const filtered = await fire('system-prompt/assemble', undefined, { agent: snake }, async () => assembled) as typeof assembled
    expect(filtered.tools.map((tool) => tool.name)).toEqual([
      'skill', 'delegate_work', 'open_canvas', 'mcp__macrobay__ask_bot'
    ])
    expect(filtered.sections.map((section) => section.name)).toEqual(['tool:open_canvas', 'persona'])

    const unmapped = makeAgent('s-selfcheck', calls)
    const untouched = await fire('system-prompt/assemble', undefined, { agent: unmapped }, async () => assembled)
    expect(untouched).toBe(assembled)
  })

  it('tools.guard 拒绝白名单外调用（含自有作用域工具），白名单内与未映射放行', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire, guards } = makeCtx()
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', calls)
    await fire('agent/created', { agent: snake })
    expect(guards).toHaveLength(1)
    const guard = guards[0]!
    expect(guard({ agent: snake, name: 'request_secret' })).toMatch(/not allowed/)
    expect(guard({ agent: snake, name: 'mcp__macrobay__get_news_material' })).toMatch(/not allowed/)
    expect(guard({ agent: snake, name: 'open_canvas' })).toBeUndefined()
    expect(guard({ agent: snake, name: 'mcp__macrobay__ask_bot' })).toBeUndefined()
    expect(guard({ agent: snake, name: 'run_code' })).toBeUndefined()
    expect(guard({ agent: makeAgent('s-selfcheck', calls), name: 'request_secret' })).toBeUndefined()
  })

  it('restrict 抛错只记一行 failed 并保持原状（assembly/guard 都不动）', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire, guards } = makeCtx()
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', calls, true)
    await fire('agent/created', { agent: snake })
    const assembled = { tools: [{ name: 'request_secret' }], sections: [] }
    await fire('system-prompt/assemble', undefined, { agent: snake }, async () => assembled)
    expect(guards[0]!({ agent: snake, name: 'request_secret' })).toBeUndefined()
    const log = readFileSync(f.appLogFile, 'utf8')
    expect(log).toContain('macrobay.tool-scope-failed')
    expect(log).toContain('restrict-failed')
  })

  it('映射到的角色没有策略条目 → 只记 failed，不 restrict、不误挡', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire, guards } = makeCtx()
    plugin.apply(ctx, configOf(f))
    const rat = makeAgent('s-rat-now', calls)
    await fire('agent/created', { agent: rat })
    expect(calls).toHaveLength(0)
    expect(guards[0]!({ agent: rat, name: 'request_secret' })).toBeUndefined()
    const log = readFileSync(f.appLogFile, 'utf8')
    expect(log).toContain('policy-role-missing')
  })

  it('state 读不到只记 state-unavailable，不破坏调用方', async () => {
    const f = fixture()
    rmSync(join(f.dshHome, 'bot', 'state.json'))
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire } = makeCtx()
    plugin.apply(ctx, configOf(f))
    await expect(fire('agent/created', { agent: makeAgent('s-snake-now', calls) })).resolves.toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(readFileSync(f.appLogFile, 'utf8')).toContain('state-unavailable')
  })

  it('MACROBAY_TOOL_SCOPE=off 时整段不注册（无监听、无 guard、无 restrict）', async () => {
    const f = fixture()
    process.env.MACROBAY_TOOL_SCOPE = 'off'
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const existing = [makeAgent('s-snake-now', calls)]
    const { ctx, handlers, guards } = makeCtx(existing)
    plugin.apply(ctx, configOf(f))
    expect(handlers.size).toBe(0)
    expect(guards).toHaveLength(0)
    expect(calls).toHaveLength(0)
  })

  it('applied 日志一行：event=macrobay.tool-scope applied，带 role 与 deny 数', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire } = makeCtx()
    plugin.apply(ctx, configOf(f))
    await fire('agent/created', { agent: makeAgent('s-snake-now', calls) })
    await fire('agent/created', { agent: makeAgent('s-snake-old', calls) })
    const lines = readFileSync(f.appLogFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    const applied = lines.filter((line) => line.event === 'macrobay.tool-scope applied')
    expect(applied).toHaveLength(1)
    expect(applied[0]?.role).toBe('zodiac-snake')
    expect(applied[0]?.deny).toBe(3)
    expect(existsSync(f.appLogFile)).toBe(true)
  })

  it('新段竞态：agent/created 时 state 还没记 freshId，第一次 assemble 前再解析并应用', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const calls: RestrictCalls = []
    const { ctx, fire, guards } = makeCtx()
    plugin.apply(ctx, configOf(f))
    const fresh = makeAgent('s-snake-fresh', calls)
    await fire('agent/created', { agent: fresh })
    expect(calls).toHaveLength(0)
    // DS Bot 此时才把 fresh 段写进 bot.segments。
    const state = JSON.parse(readFileSync(join(f.dshHome, 'bot', 'state.json'), 'utf8'))
    state.bots['bot-snake'].segments.push({ sessionId: 's-snake-fresh' })
    writeFileSync(join(f.dshHome, 'bot', 'state.json'), JSON.stringify(state))
    const assembled = { tools: [{ name: 'open_canvas' }, { name: 'request_secret' }], sections: [] }
    const filtered = await fire('system-prompt/assemble', undefined, { agent: fresh }, async () => assembled) as typeof assembled
    expect(calls).toHaveLength(1)
    expect(filtered.tools.map((tool) => tool.name)).toEqual(['open_canvas'])
    expect(guards[0]!({ agent: fresh, name: 'request_secret' })).toMatch(/not allowed/)
  })
})
