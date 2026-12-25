import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import { scanToolScopeUsage, toolCallNamesOf } from './dshToolScopeUsage.ts'

const tempDirs: string[] = []
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'mb-tool-scope-usage-'))
  tempDirs.push(root)
  const dshHome = join(root, 'dsh-home')
  mkdirSync(join(dshHome, 'bot'), { recursive: true })
  return { root, dshHome }
}
const writeSession = (dshHome: string, sessionId: string, events: readonly Record<string, unknown>[], workspace = 'ws') => {
  const dir = join(dshHome, 'sessions', workspace, sessionId)
  mkdirSync(dir, { recursive: true })
  const text = events.map((event) => JSON.stringify(event)).join('\n') + '\n'
  const file = join(dir, 'session.v4.jsonl.zstd')
  writeFileSync(file, zstdCompressSync(Buffer.from(text)))
  return file
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('剪固定前缀：近 7 天用量扫描（按角色归属）', () => {
  it('按会话→角色归属并集；未映射会话、窗口外文件不读；坏帧记 unreadable 不补 0', () => {
    const { root, dshHome } = fixture()
    writeFileSync(join(root, 'dsbot-roster.json'), JSON.stringify({
      version: 1,
      bots: { 'zodiac-snake': 'bot-snake', 'zodiac-dog': 'bot-dog' }
    }))
    writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({
      mainBotIds: [],
      bots: {
        'bot-snake': { id: 'bot-snake', name: '巳蛇 · 新闻编辑部', sessionId: 's-snake-now', segments: [{ sessionId: 's-snake-old' }, { sessionId: 's-snake-bad' }] },
        'bot-dog': { id: 'bot-dog', name: '戌狗 · 合约赌坊', sessionId: 's-dog-now', segments: [] }
      },
      rooms: {}
    }))
    const now = Date.now()
    writeSession(dshHome, 's-snake-now', [
      { type: 'tool/call', data: { callId: 'c1', name: 'bash' } },
      { type: 'tool/call', data: { callId: 'c2', name: 'mcp__macrobay__get_news_material' } },
      { type: 'assistant/message', data: {} }
    ])
    writeSession(dshHome, 's-snake-old', [{ type: 'tool/call', data: { callId: 'c3', name: 'bash' } }])
    mkdirSync(join(dshHome, 'sessions', 'ws', 's-snake-bad'), { recursive: true })
    writeFileSync(join(dshHome, 'sessions', 'ws', 's-snake-bad', 'session.v4.jsonl.zstd'), 'not-zstd')
    writeSession(dshHome, 's-dog-now', [{ type: 'tool/call', data: { callId: 'd1', name: 'glob' } }])
    writeSession(dshHome, 's-unmapped', [{ type: 'tool/call', data: { callId: 'u1', name: 'bash' } }])
    const old = writeSession(dshHome, 's-old-file', [{ type: 'tool/call', data: { callId: 'o1', name: 'web_search' } }])
    utimesSync(old, new Date(now - 8 * 24 * 60 * 60 * 1000), new Date(now - 8 * 24 * 60 * 60 * 1000))

    const result = scanToolScopeUsage({ dshHome, root, now })
    expect(result.ok).toBe(true)
    expect(result.usage['zodiac-snake']).toEqual(['bash', 'mcp__macrobay__get_news_material'])
    expect(result.usage['zodiac-dog']).toEqual(['glob'])
    expect(result.files).toBe(4)
    expect(result.mappedSessions).toBe(3)
    expect(result.unreadable).toBe(1)
  })

  it('state / sessions 读不到返回 ok:false + 具名原因，不是空用量', () => {
    const { root, dshHome } = fixture()
    expect(scanToolScopeUsage({ dshHome, root }).reason).toBe('state-unavailable')
    writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({ bots: {}, rooms: {} }))
    expect(scanToolScopeUsage({ dshHome, root }).reason).toBe('sessions-unavailable')
  })

  it('纯解析只认 tool/call 的 name；坏行跳过', () => {
    const names = toolCallNamesOf([
      '{"type":"tool/call","data":{"name":"bash"}}',
      'not json',
      '{"type":"tool/result","data":{"name":"should-not-count"}}',
      '{"type":"tool/call","data":{"name":"mcp__macrobay__get_news_material"}}'
    ].join('\n'))
    expect(names).toEqual(['bash', 'mcp__macrobay__get_news_material'])
  })
})
