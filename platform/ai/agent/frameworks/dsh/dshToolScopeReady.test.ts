import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { TOOL_SCOPE_BLOCK_BEGIN, TOOL_SCOPE_BLOCK_END } from './dshPatchWriter.ts'
import { ensureToolScopeBotPresetsOnReady } from './dshToolScopeReady.ts'
import { toolScopeProfilePaths } from './dshToolScopeProfile.ts'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'mb-tool-scope-ready-'))
  tempDirs.push(root)
  const dshHome = join(root, 'dsh-home')
  mkdirSync(join(dshHome, 'bot'), { recursive: true })
  mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
  writeFileSync(join(root, 'dsbot-roster.json'), JSON.stringify({
    version: 1,
    bots: { 'zodiac-snake': 'bot-snake', 'zodiac-dog': 'bot-dog' }
  }))
  writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({
    mainBotIds: ['bot-chief'],
    bots: {
      'bot-chief': { id: 'bot-chief', name: '小道童一卦', sessionId: 's-chief', segments: [] },
      'bot-snake': { id: 'bot-snake', name: '巳蛇 · 新闻编辑部', sessionId: 's-snake', segments: [] },
      'bot-dog': { id: 'bot-dog', name: '戌狗 · 合约赌坊', sessionId: 's-dog', segments: [], agentPreset: 'macrobay-scope-zodiac-dog' },
      'bot-channel': { id: 'bot-channel', name: '祖师爷', sessionId: 's-channel', segments: [] },
      'bot-selfcheck': { id: 'bot-selfcheck', name: '自检·系统', sessionId: 's-selfcheck', segments: [] }
    },
    rooms: {}
  }))
  const paths = toolScopeProfilePaths(dshHome)
  writeFileSync(paths.policyFile, JSON.stringify({ version: 1, roles: {} }))
  writeFileSync(paths.patchFile, [
    '- id: workspace-controller',
    '  config: {}',
    TOOL_SCOPE_BLOCK_BEGIN,
    '- insert: []',
    TOOL_SCOPE_BLOCK_END,
    ''
  ].join('\n'))
  return { root, dshHome }
}

const makeFetch = () => {
  const requests: Array<{ url: string; method: string; body?: unknown }> = []
  const fetchImpl = (async (url: string, init?: { method?: string; body?: string }) => {
    requests.push({ url, method: init?.method ?? 'GET', ...(init?.body === undefined ? {} : { body: JSON.parse(init.body) }) })
    return { ok: true, status: 200, json: async () => ({ ok: true }) } as unknown as Response
  }) as unknown as typeof fetch
  return { requests, fetchImpl }
}

const updates = (requests: Array<{ url: string; body?: unknown }>): Array<Record<string, unknown>> =>
  requests
    .filter((request) => request.url.endsWith('/api/bot'))
    .map((request) => (request.body as { endpoint: string; payload: Record<string, unknown> }).payload)

describe('剪固定前缀：ready 后切换 scope preset', () => {
  it('只把角色 bot 指到 macrobay-scope-<role>；已对准的不发；自检不碰；第二次无动作', async () => {
    const f = fixture()
    const { requests, fetchImpl } = makeFetch()
    const result = await ensureToolScopeBotPresetsOnReady({
      url: 'http://127.0.0.1:1/?token=test', dshHome: f.dshHome, root: f.root, fetchImpl, env: {}
    })
    expect(result.updated).toBe(3)
    const payloads = updates(requests)
    expect(payloads).toEqual(expect.arrayContaining([
      { id: 'bot-chief', agentPreset: 'macrobay-scope-chief' },
      { id: 'bot-snake', agentPreset: 'macrobay-scope-zodiac-snake' },
      { id: 'bot-channel', agentPreset: 'macrobay-scope-channel-bot' }
    ]))
    expect(payloads).toHaveLength(3)
    expect(payloads.some((payload) => payload.id === 'bot-dog')).toBe(false)
    expect(payloads.some((payload) => payload.id === 'bot-selfcheck')).toBe(false)

    // 模拟 update-bot 落盘后再跑一次：一个请求都不发。
    const state = JSON.parse(readFileSync(join(f.dshHome, 'bot', 'state.json'), 'utf8'))
    for (const payload of payloads) state.bots[payload.id as string].agentPreset = payload.agentPreset
    writeFileSync(join(f.dshHome, 'bot', 'state.json'), JSON.stringify(state))
    const second = makeFetch()
    const again = await ensureToolScopeBotPresetsOnReady({
      url: 'http://127.0.0.1:1/?token=test', dshHome: f.dshHome, root: f.root, fetchImpl: second.fetchImpl, env: {}
    })
    expect(again.updated).toBe(0)
    expect(second.requests).toHaveLength(0)
  })

  it('env off：只把仍带 macrobay-scope- 前缀的 agentPreset 清回空串', async () => {
    const f = fixture()
    const state = JSON.parse(readFileSync(join(f.dshHome, 'bot', 'state.json'), 'utf8'))
    state.bots['bot-snake'].agentPreset = 'macrobay-scope-zodiac-snake'
    writeFileSync(join(f.dshHome, 'bot', 'state.json'), JSON.stringify(state))
    const { requests, fetchImpl } = makeFetch()
    const result = await ensureToolScopeBotPresetsOnReady({
      url: 'http://127.0.0.1:1/?token=test', dshHome: f.dshHome, root: f.root, fetchImpl,
      env: { MACROBAY_TOOL_SCOPE: 'off' }
    })
    expect(result.cleared).toBe(2)
    expect(updates(requests)).toEqual(expect.arrayContaining([
      { id: 'bot-snake', agentPreset: '' },
      { id: 'bot-dog', agentPreset: '' }
    ]))
    expect(updates(requests)).toHaveLength(2)
  })

  it('准备块 / policy 不在时不切、不发请求（失败留原状）', async () => {
    const f = fixture()
    const paths = toolScopeProfilePaths(f.dshHome)
    writeFileSync(paths.patchFile, '- id: workspace-controller\n  config: {}\n')
    const { requests, fetchImpl } = makeFetch()
    const result = await ensureToolScopeBotPresetsOnReady({
      url: 'http://127.0.0.1:1/?token=test', dshHome: f.dshHome, root: f.root, fetchImpl, env: {}
    })
    expect(result.reason).toBe('scope-block-missing')
    expect(requests).toHaveLength(0)
  })

  it('update-bot 失败只计 failed 并继续其它 bot', async () => {
    const f = fixture()
    const requests: unknown[] = []
    const fetchImpl = (async (url: string, init?: { method?: string; body?: string }) => {
      requests.push(url)
      if (url.endsWith('/api/bot')) {
        const body = JSON.parse(init?.body ?? '{}') as { payload: { id: string } }
        return { ok: body.payload.id !== 'bot-snake', status: body.payload.id === 'bot-snake' ? 500 : 200 } as unknown as Response
      }
      return { ok: true, status: 200 } as unknown as Response
    }) as unknown as typeof fetch
    const result = await ensureToolScopeBotPresetsOnReady({
      url: 'http://127.0.0.1:1/?token=test', dshHome: f.dshHome, root: f.root, fetchImpl, env: {}
    })
    expect(result.failed).toBe(1)
    expect(result.updated).toBe(2)
  })

  it('update-bot 状态 200 但信封 ok:false 也计 failed（不能当成功）', async () => {
    const f = fixture()
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/api/bot')) {
        return { ok: true, status: 200, json: async () => ({ ok: false, error: { code: 'agent-preset/broken' } }) } as unknown as Response
      }
      return { ok: true, status: 200 } as unknown as Response
    }) as unknown as typeof fetch
    const result = await ensureToolScopeBotPresetsOnReady({
      url: 'http://127.0.0.1:1/?token=test', dshHome: f.dshHome, root: f.root, fetchImpl, env: {}
    })
    expect(result.updated).toBe(0)
    expect(result.failed).toBe(3)
  })
})
