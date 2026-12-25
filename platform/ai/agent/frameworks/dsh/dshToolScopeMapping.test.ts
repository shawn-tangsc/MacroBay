import { describe, expect, it } from 'vitest'

import {
  buildToolScopeRoleMap,
  parseToolScopeBotState,
  type ToolScopeBotState
} from './dshToolScopeMapping.ts'

const state: ToolScopeBotState = parseToolScopeBotState(JSON.stringify({
  mainBotIds: ['bot-chief'],
  bots: {
    'bot-chief': { id: 'bot-chief', name: '小道童一卦', sessionId: 's-chief-now', segments: [{ sessionId: 's-chief-old' }] },
    'bot-snake': {
      id: 'bot-snake', name: '巳蛇 · 新闻编辑部', sessionId: 's-snake-now',
      segments: [{ sessionId: 's-snake-1' }, { sessionId: 's-snake-2' }],
      tasks: [{ sessionId: 's-snake-task', segments: [{ sessionId: 's-snake-task-old' }] }]
    },
    'bot-channel': { id: 'bot-channel', name: '祖师爷', sessionId: 's-channel-now', segments: [] },
    'bot-selfcheck': { id: 'bot-selfcheck', name: '自检·系统', sessionId: 's-selfcheck', segments: [] }
  },
  rooms: {
    'room-1': {
      id: 's-room-own',
      sessionId: 's-room-own',
      parts: [{ sessionId: 's-room-old' }],
      sessions: { 'bot-snake': 's-snake-group-now', 'bot-chief': 's-chief-group-now' },
      segments: {
        'bot-snake': [{ sessionId: 's-snake-group-old' }],
        'bot-chief': [{ sessionId: 's-chief-group-old' }]
      }
    }
  }
}))!

const rosterMap = {
  'zodiac-snake': 'bot-snake',
  'zodiac-rat': 'bot-rat-not-in-state'
}

describe('剪固定前缀：sessionId → 角色映射（阻断 2）', () => {
  const map = buildToolScopeRoleMap({ state, rosterMap })

  it('bot 自身 sessionId 与历次换段都命中角色', () => {
    expect(map.roleByBotId['bot-snake']).toBe('zodiac-snake')
    expect(map.roleBySessionId['s-snake-now']).toBe('zodiac-snake')
    expect(map.roleBySessionId['s-snake-1']).toBe('zodiac-snake')
    expect(map.roleBySessionId['s-snake-2']).toBe('zodiac-snake')
  })

  it('后台任务 session / segments 命中 bot 的角色', () => {
    expect(map.roleBySessionId['s-snake-task']).toBe('zodiac-snake')
    expect(map.roleBySessionId['s-snake-task-old']).toBe('zodiac-snake')
  })

  it('群成员会话 room.sessions[botId] / room.segments[botId] 命中该 bot 的角色', () => {
    expect(map.roleBySessionId['s-snake-group-now']).toBe('zodiac-snake')
    expect(map.roleBySessionId['s-snake-group-old']).toBe('zodiac-snake')
    expect(map.roleBySessionId['s-chief-group-now']).toBe('chief')
    expect(map.roleBySessionId['s-chief-group-old']).toBe('chief')
  })

  it('房间自己的 relay 会话归 group-relay；chief 按 mainBotIds 认，祖师爷按固定名认', () => {
    expect(map.roleBySessionId['s-room-own']).toBe('group-relay')
    expect(map.roleBySessionId['s-room-old']).toBe('group-relay')
    expect(map.roleBySessionId['s-chief-now']).toBe('chief')
    expect(map.roleBySessionId['s-chief-old']).toBe('chief')
    expect(map.roleBySessionId['s-channel-now']).toBe('channel-bot')
  })

  it('未映射会话（自检 / 用户直连 / 不在 state 的 roster）不碰', () => {
    expect(map.roleBySessionId['s-selfcheck']).toBeUndefined()
    expect(map.roleBySessionId['s-user-direct']).toBeUndefined()
    expect(map.roleBySessionId['s-rat-any']).toBeUndefined()
    expect(map.roleByBotId['bot-selfcheck']).toBeUndefined()
  })

  it('坏 JSON / 缺 home 读不到返回 undefined，不猜', () => {
    expect(parseToolScopeBotState('{not json')).toBeUndefined()
    expect(parseToolScopeBotState('[]')).toBeUndefined()
    expect(parseToolScopeBotState(JSON.stringify({ bots: null }))?.bots).toEqual({})
  })
})
