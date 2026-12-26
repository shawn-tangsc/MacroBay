import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

type Handler = (...args: unknown[]) => unknown
type ToolDef = { name: string }

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  delete process.env.MACROBAY_TOOL_SCOPE
})

const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-tool-scope-plugin-'))
  tempDirs.push(dir)
  return dir
}

const ALL_TOOLS: ToolDef[] = [
  { name: 'skill' },
  { name: 'delegate_work' },
  { name: 'open_canvas' },
  { name: 'group_relay' },
  { name: 'read' },
  { name: 'mcp__macrobay__ask_bot' },
  { name: 'request_secret' },
  { name: 'attach_capability' },
  { name: 'cua_run_code' },
  { name: 'update_bot' },
  { name: 'group_goal' },
  { name: 'mcp__macrobay__get_news_material' },
  { name: 'web_fetch' },
  { name: 'run_code' }
]
const SNAKE_KEEP = ['skill', 'delegate_work', 'open_canvas', 'group_relay', 'read', 'mcp__macrobay__ask_bot']

function makeTools(options: { restrictThrows?: boolean; hostsThrows?: boolean; noHosts?: boolean } = {}) {
  const restrictCalls: Array<{ deny?: string[] }> = []
  const guards: Handler[] = []
  let host: { getAll: (scope?: unknown) => ToolDef[]; get: (name: string, scope?: unknown) => ToolDef | undefined } | undefined
  const defs = ALL_TOOLS
  const base = {
    get: (name: string) => defs.find((definition) => definition.name === name),
    getAll: () => defs
  }
  const service = {
    restrict: (filter: { deny?: string[] }) => {
      restrictCalls.push(filter)
      if (options.restrictThrows === true) throw new Error('restrict-failed-for-test')
      return () => undefined
    },
    setHosts: (registry: {
      include: (view: { get: (name: string) => ToolDef | undefined; getAll: () => ToolDef[] }) => () => void
    }) => {
      if (options.noHosts === true) throw new Error('setHosts missing')
      if (options.hostsThrows === true) throw new Error('setHosts-failed-for-test')
      if (host !== undefined) throw new Error('Only one root tool registry may be installed')
      registry.include({ get: base.get, getAll: base.getAll })
      host = registry as unknown as typeof host
      return () => { host = undefined }
    },
    getAll: () => (host !== undefined ? host.getAll(undefined) : base.getAll()),
    get: (name: string) => (host !== undefined ? host.get(name, undefined) : base.get(name)),
    guard: (handler: Handler) => {
      guards.push(handler)
      return () => undefined
    },
    _restrictCalls: restrictCalls,
    _guards: guards,
    _hasHost: () => host !== undefined
  }
  return service
}

type FakeAgent = {
  id: string
  session: { id: string; header: { agentPreset?: string } }
  ctx: { get: (name: string) => unknown }
}

const makeAgent = (id: string, tools: ReturnType<typeof makeTools>, options: { preset?: string } = {}): FakeAgent => ({
  id,
  session: { id, header: options.preset === undefined ? {} : { agentPreset: options.preset } },
  ctx: {
    get: (name: string) => (name === 'tools' ? tools : undefined)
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
        keep: SNAKE_KEEP,
        deny: ['mcp__macrobay__get_news_material', 'request_secret', 'web_fetch', 'run_code']
      },
      chief: { keep: ['skill'], deny: ['request_secret'] },
      'channel-bot': { keep: ['skill'], deny: ['request_secret'] },
      'group-relay': { keep: ['group_relay'], deny: ['skill', 'request_secret'] },
      'zodiac-rooster': { keep: ['skill', 'schedule_list'], deny: ['request_secret'] }
    }
  }))
  return { dir, dshHome, policyFile, appLogFile }
}

const makeCtx = (input: {
  tools: ReturnType<typeof makeTools>
  agents?: FakeAgent[]
  llm?: { stream: (options: Record<string, unknown>) => unknown }
}) => {
  const handlers = new Map<string, Handler[]>()
  const ctx = {
    on: (event: string, handler: Handler) => {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
    },
    get: (name: string) => {
      if (name === 'tools') return input.tools
      if (name === 'agents') return { list: () => input.agents ?? [] }
      if (name === 'llm') return input.llm
      return undefined
    }
  }
  const fire = async (event: string, ...args: unknown[]): Promise<unknown> => {
    let result: unknown
    for (const handler of handlers.get(event) ?? []) result = await handler(...args)
    return result
  }
  return { ctx, handlers, fire }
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

describe('剪固定前缀插件：真实 DSH 语义（host 过滤 + restrict + guard）', () => {
  it('agent/created 首问前就按 session.header.agentPreset 命中并装 host：getAll 只剩 keep，无须等 state 写入', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    // 不写 state：新段 sessionId 不在 state.json 里，靠 header 的 macrobay-scope-zodiac-snake 命中。
    const snake = makeAgent('s-snake-brand-new', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    expect(tools._restrictCalls).toHaveLength(1)
    expect(tools._restrictCalls[0]?.deny).not.toContain('run_code')
    expect(tools._hasHost()).toBe(true)
    // 模拟 ToolStep.capture(this.loopCtx.tools, agent)：tools.getAll(agent) 经 host 只给 keep。
    const firstRequestNames = tools.getAll().map((definition) => definition.name).sort()
    expect(firstRequestNames).toEqual([...SNAKE_KEEP].sort())
    for (const hidden of ['request_secret', 'attach_capability', 'cua_run_code', 'update_bot', 'group_goal', 'mcp__macrobay__get_news_material', 'web_fetch', 'run_code']) {
      expect(firstRequestNames).not.toContain(hidden)
      expect(tools.get(hidden)).toBeUndefined()
    }
    // guard 注册成功（旧实现这里因 ctx.tools without inject 抛错）。
    expect(tools._guards).toHaveLength(1)
    const log = readFileSync(f.appLogFile, 'utf8')
    expect(log).toContain('macrobay.tool-scope applied')
    expect(log).not.toContain('register-failed')
    expect(log).not.toContain('guard-unavailable')
  })

  it('guard 拒绝 keep 外调用（含 own/MCP），放行 keep 内与 run_code；未映射放行', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    const guard = tools._guards[0]!
    expect(guard({ agent: snake, name: 'request_secret' })).toMatch(/not allowed/)
    expect(guard({ agent: snake, name: 'cua_run_code' })).toMatch(/not allowed/)
    expect(guard({ agent: snake, name: 'mcp__macrobay__get_news_material' })).toMatch(/not allowed/)
    expect(guard({ agent: snake, name: 'open_canvas' })).toBeUndefined()
    expect(guard({ agent: snake, name: 'mcp__macrobay__ask_bot' })).toBeUndefined()
    expect(guard({ agent: snake, name: 'run_code' })).toBeUndefined()
    const unmapped = makeAgent('s-selfcheck', tools)
    expect(guard({ agent: unmapped, name: 'request_secret' })).toBeUndefined()
  })

  it('system-prompt/assemble 只过滤 tool:* sections（不碰不存在的 tools 字段）', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    const assembly = {
      sections: [
        { name: 'tool:open_canvas' },
        { name: 'tool:request_secret' },
        { name: 'tool:mcp__macrobay__get_news_material' },
        { name: 'persona' }
      ],
      contexts: [],
      variables: {}
    }
    const filtered = await fire('system-prompt/assemble', undefined, { agent: snake }, async () => assembly) as typeof assembly
    expect(filtered.sections.map((section) => section.name)).toEqual(['tool:open_canvas', 'persona'])
    expect('tools' in filtered).toBe(false)
    const unmapped = makeAgent('s-selfcheck', tools)
    expect(await fire('system-prompt/assemble', undefined, { agent: unmapped }, async () => assembly)).toBe(assembly)
  })

  it('system-prompt/assemble 保留共享 guidance 段 tool:schedule（keep 含 schedule_* 时），无 schedule_* 才删', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    const rooster = makeAgent('s-rooster-now', tools, { preset: 'macrobay-scope-zodiac-rooster' })
    await fire('agent/created', { agent: rooster })
    const assembly = {
      sections: [
        { name: 'tool:schedule' },
        { name: 'tool:subagent' },
        { name: 'tool:unrelated' },
        { name: 'persona' }
      ]
    }
    const filtered = await fire('system-prompt/assemble', undefined, { agent: rooster }, async () => assembly) as typeof assembly
    expect(filtered.sections.map((section) => section.name)).toEqual(['tool:schedule', 'persona'])
    // 蛇的 keep 没有 schedule_*，共享段仍应删。
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    const snakeFiltered = await fire('system-prompt/assemble', undefined, { agent: snake }, async () => ({ sections: [{ name: 'tool:schedule' }, { name: 'persona' }] })) as { sections: Array<{ name: string }> }
    expect(snakeFiltered.sections.map((section) => section.name)).toEqual(['persona'])
  })

  it('无 header 时回退 state 映射：segments/群会话/房间 relay/任务会话命中；未映射不碰', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    for (const id of ['s-snake-now', 's-snake-old', 's-snake-group-now', 's-snake-group-old']) {
      await fire('agent/created', { agent: makeAgent(id, tools) })
      expect(tools._hasHost()).toBe(true)
    }
    expect(tools._restrictCalls).toHaveLength(4)
    const relayTools = makeTools()
    const relayCtx = makeCtx({ tools: relayTools, agents: [] })
    plugin.apply(relayCtx.ctx, configOf(f))
    await relayCtx.fire('agent/created', { agent: makeAgent('s-room-own', relayTools) })
    expect(relayTools.getAll().map((definition) => definition.name)).toEqual(['group_relay'])
    const unmappedTools = makeTools()
    const unmappedCtx = makeCtx({ tools: unmappedTools, agents: [] })
    plugin.apply(unmappedCtx.ctx, configOf(f))
    await unmappedCtx.fire('agent/created', { agent: makeAgent('s-selfcheck', unmappedTools) })
    expect(unmappedTools._restrictCalls).toHaveLength(0)
    expect(unmappedTools._hasHost()).toBe(false)
  })

  it('加载时对 ctx.get(agents).list() 的既有 live agent 应用（含 header 命中）', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const existing = [makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' }), makeAgent('s-selfcheck', tools)]
    const { ctx } = makeCtx({ tools, agents: existing })
    plugin.apply(ctx, configOf(f))
    expect(tools._restrictCalls).toHaveLength(1)
    expect(tools.getAll().map((definition) => definition.name).sort()).toEqual([...SNAKE_KEEP].sort())
  })

  it('restrict 失败但 host 成功：仍由 host 收窄首问、guard 生效（不把一层失败当整层失败）', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools({ restrictThrows: true })
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    expect(tools.getAll().map((definition) => definition.name).sort()).toEqual([...SNAKE_KEEP].sort())
    expect(tools._guards[0]!({ agent: snake, name: 'request_secret' })).toMatch(/not allowed/)
    const log = readFileSync(f.appLogFile, 'utf8')
    expect(log).toContain('restrict-failed')
    expect(log).toContain('macrobay.tool-scope applied')
  })

  it('restrict 与 host 都失败：保持原状，guard/sections 不生效', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools({ restrictThrows: true, hostsThrows: true })
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    expect(tools.getAll()).toHaveLength(ALL_TOOLS.length)
    expect(tools._guards[0]!({ agent: snake, name: 'request_secret' })).toBeUndefined()
    const assembly = { sections: [{ name: 'tool:request_secret' }] }
    expect(await fire('system-prompt/assemble', undefined, { agent: snake }, async () => assembly)).toBe(assembly)
  })

  it('host 失败但 restrict 成功：llm/stream 兜底按 keep 过滤模型请求（不重入死循环）', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools({ hostsThrows: true })
    const captured: Array<Record<string, unknown>> = []
    const llm = { stream: (options: Record<string, unknown>) => { captured.push(options); return { via: 'filtered' } } }
    const { ctx, fire } = makeCtx({ tools, agents: [], llm })
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    const options = { sessionId: 's-snake-now', tools: ALL_TOOLS.map((definition) => ({ name: definition.name })) }
    const result = await fire('llm/stream', options, () => 'original')
    expect(result).toEqual({ via: 'filtered' })
    expect(captured).toHaveLength(1)
    expect((captured[0]?.tools as Array<{ name: string }>).map((definition) => definition.name).sort()).toEqual([...SNAKE_KEEP].sort())
    // 已过滤的请求再进 llm/stream 直接 next，不会重入。
    const second = await fire('llm/stream', captured[0], () => 'next-pass')
    expect(second).toBe('next-pass')
  })

  it('映射到的角色没有策略条目 → 只记 failed，不装 host/不碰', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    await fire('agent/created', { agent: makeAgent('s-rat-now', tools) })
    expect(tools._hasHost()).toBe(false)
    expect(tools._restrictCalls).toHaveLength(0)
    expect(tools._guards[0]!({ agent: makeAgent('s-rat-now', tools), name: 'request_secret' })).toBeUndefined()
    expect(readFileSync(f.appLogFile, 'utf8')).toContain('policy-role-missing')
  })

  it('state 读不到且 header 无 preset 只记 state-unavailable，不破坏调用方', async () => {
    const f = fixture()
    rmSync(join(f.dshHome, 'bot', 'state.json'))
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    await expect(fire('agent/created', { agent: makeAgent('s-snake-now', tools) })).resolves.toBeUndefined()
    expect(tools._hasHost()).toBe(false)
    expect(readFileSync(f.appLogFile, 'utf8')).toContain('state-unavailable')
  })

  it('MACROBAY_TOOL_SCOPE=off 时整段不注册', async () => {
    const f = fixture()
    process.env.MACROBAY_TOOL_SCOPE = 'off'
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, handlers } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    expect(handlers.size).toBe(0)
    expect(tools._guards).toHaveLength(0)
    expect(tools._restrictCalls).toHaveLength(0)
  })

  it('applied 日志带 role/deny，host 与 restrict 均生效', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    await fire('agent/created', { agent: makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' }) })
    const lines = readFileSync(f.appLogFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    const applied = lines.filter((line) => line.event === 'macrobay.tool-scope applied')
    expect(applied).toHaveLength(1)
    expect(applied[0]?.role).toBe('zodiac-snake')
    expect(applied[0]?.deny).toBe(3)
    expect(applied[0]?.restrict).toBe(true)
    expect(applied[0]?.host).toBe(true)
  })

  it('同一 session 不重复 restrict / host（幂等）', async () => {
    const f = fixture()
    const plugin = await loadPlugin()
    const tools = makeTools()
    const { ctx, fire } = makeCtx({ tools, agents: [] })
    plugin.apply(ctx, configOf(f))
    const snake = makeAgent('s-snake-now', tools, { preset: 'macrobay-scope-zodiac-snake' })
    await fire('agent/created', { agent: snake })
    await fire('agent/created', { agent: snake })
    expect(tools._restrictCalls).toHaveLength(1)
  })
})
