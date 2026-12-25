/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：**会话 id → 角色** 的只读解析（主进程与测试共用；profile 插件里有一份等价的纯 JS 实现）。
 *
 * 为什么不只写 roster 的 role→botId（架构师阻断 2 的真机事实）：
 *  - DS Bot 每次换段会把 `bot.sessionId` 换成新的 session id，旧段进 `bot.segments`；
 *  - 群成员会话在 `room.sessions[botId]` / `room.segments[botId][]`；
 *  - 房间自己的 relay 会话是 `room.id` / `room.sessionId` / `room.parts[].sessionId`；
 *  - 后台任务另有 `bot.tasks[].sessionId` / `segments[]`。
 * 只要漏一层，第一次换段后插件就匹配不到角色（静默不限制）或错限。所以这里把当前 state 里**所有**
 * 可归属的 live session id 都展开；插件在 agent/created 时现读现算，不依赖启动时静态快照。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CHANNEL_BOT_NAME, CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'

export type ToolScopeRosterMap = Readonly<Record<string, string>>

type JsonRecord = Record<string, unknown>

export type ToolScopeBotState = Readonly<{
  bots: Readonly<Record<string, JsonRecord>>
  rooms: Readonly<Record<string, JsonRecord>>
  mainBotIds: readonly string[]
  /** 能力库里 kind=skill 的技能（name → content/description），用于技能目录白名单与提醒文字扫描。 */
  capabilitySkills: Readonly<Record<string, Readonly<{ content?: string; description?: string }>>>
  /** botId → 它 capabilities 里挂载的技能名（只收能力库里 kind=skill 的）。 */
  botSkills: Readonly<Record<string, readonly string[]>>
  /** botId → instructions 原文（扫「文本点名的技能」）。 */
  botInstructions: Readonly<Record<string, string>>
}>

const recordOf = (value: unknown): JsonRecord | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : undefined

const arrayOf = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : []

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined

/** 读 `<dshHome>/bot/state.json` 的工具面投影；读不到/坏 JSON 返回 undefined（调用方不改动任何东西）。 */
export function readToolScopeBotState(dshHome: string): ToolScopeBotState | undefined {
  let raw: string
  try {
    raw = readFileSync(join(dshHome, 'bot', 'state.json'), 'utf8')
  } catch {
    return undefined
  }
  return parseToolScopeBotState(raw)
}

/** 可注入的读文件口（主进程用默认实现；用例直接喂 JSON 字符串）。 */
export function parseToolScopeBotState(raw: string): ToolScopeBotState | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  const root = recordOf(parsed)
  if (root === undefined) return undefined
  const capabilitySkills: Record<string, Readonly<{ content?: string; description?: string }>> = {}
  const items = recordOf(recordOf(root.capabilities)?.items) ?? {}
  for (const [key, value] of Object.entries(items)) {
    const item = recordOf(value)
    if (item === undefined || item.kind !== 'skill') continue
    const name = stringOf(item.name) ?? key
    capabilitySkills[name] = Object.freeze({
      ...(typeof item.content === 'string' ? { content: item.content } : {}),
      ...(typeof item.description === 'string' ? { description: item.description } : {})
    })
  }
  const bots = recordOf(root.bots) ?? {}
  const botSkills: Record<string, readonly string[]> = {}
  const botInstructions: Record<string, string> = {}
  for (const [botId, value] of Object.entries(bots)) {
    const bot = recordOf(value)
    if (bot === undefined) continue
    const mounted = arrayOf(bot.capabilities)
      .filter((name): name is string => typeof name === 'string' && capabilitySkills[name] !== undefined)
    botSkills[botId] = Object.freeze([...new Set(mounted)])
    if (typeof bot.instructions === 'string') botInstructions[botId] = bot.instructions
  }
  return Object.freeze({
    bots: Object.freeze(bots as Readonly<Record<string, JsonRecord>>),
    rooms: Object.freeze((recordOf(root.rooms) ?? {}) as Readonly<Record<string, JsonRecord>>),
    mainBotIds: Object.freeze(arrayOf(root.mainBotIds).filter((id): id is string => typeof id === 'string' && id.trim() !== '')),
    capabilitySkills: Object.freeze(capabilitySkills),
    botSkills: Object.freeze(botSkills),
    botInstructions: Object.freeze(botInstructions)
  })
}

export type ToolScopeRoleMap = Readonly<{
  /** botId → roleId（含 chief / channel-bot；未识别的不在表内）。 */
  roleByBotId: Readonly<Record<string, string>>
  /** sessionId → roleId（含换段、群成员、房间 relay、后台任务；未识别的不在表内）。 */
  roleBySessionId: Readonly<Record<string, string>>
}>

/**
 * 从 state + roster 展开角色映射。纯函数：不读文件、不联网。
 *
 * rosterMap 是「角色 id → bot id」（`dsbot-roster.json` 的 bots 字段）；mainBotIds 与固定名字给出固定角色。
 * 同一 bot 同时被 roster 与固定规则命中时固定规则优先（chief 用 mainBotIds 认，改名也不丢）。
 */
export function buildToolScopeRoleMap(input: {
  state: ToolScopeBotState
  rosterMap: ToolScopeRosterMap
}): ToolScopeRoleMap {
  const roleByBotId: Record<string, string> = {}
  for (const [roleId, botId] of Object.entries(input.rosterMap)) {
    if (botId !== '') roleByBotId[botId] = roleId
  }
  for (const botId of input.state.mainBotIds) roleByBotId[botId] = 'chief'
  for (const [botId, bot] of Object.entries(input.state.bots)) {
    const name = stringOf(bot.name)
    if (name === CHANNEL_BOT_NAME) roleByBotId[botId] = 'channel-bot'
    if (name === CHIEF_NAME && roleByBotId[botId] === undefined) roleByBotId[botId] = 'chief'
  }

  const roleBySessionId: Record<string, string> = {}
  const add = (sessionId: unknown, roleId: string): void => {
    const id = stringOf(sessionId)
    if (id !== undefined) roleBySessionId[id] = roleId
  }
  const addSegments = (segments: unknown, roleId: string): void => {
    for (const segment of arrayOf(segments)) add(recordOf(segment)?.sessionId, roleId)
  }
  for (const [botId, bot] of Object.entries(input.state.bots)) {
    const roleId = roleByBotId[botId]
    if (roleId === undefined) continue
    add(bot.sessionId, roleId)
    addSegments(bot.segments, roleId)
    for (const task of arrayOf(bot.tasks)) {
      const taskRecord = recordOf(task)
      if (taskRecord === undefined) continue
      add(taskRecord.sessionId, roleId)
      addSegments(taskRecord.segments, roleId)
      addSegments(taskRecord.inheritedSegments, roleId)
    }
  }
  for (const room of Object.values(input.state.rooms)) {
    for (const [botId, sessionId] of Object.entries(recordOf(room.sessions) ?? {})) {
      const roleId = roleByBotId[botId]
      if (roleId !== undefined) add(sessionId, roleId)
    }
    for (const [botId, segments] of Object.entries(recordOf(room.segments) ?? {})) {
      const roleId = roleByBotId[botId]
      if (roleId === undefined) continue
      if (Array.isArray(segments)) addSegments(segments, roleId)
      else add(recordOf(segments)?.sessionId, roleId)
    }
    // 房间自己的 relay 会话（无 bot 的 ownerless Session）：归伪角色 group-relay，只允许 group_relay。
    add(room.id, 'group-relay')
    add(room.sessionId, 'group-relay')
    addSegments(room.parts, 'group-relay')
  }
  return Object.freeze({ roleByBotId: Object.freeze(roleByBotId), roleBySessionId: Object.freeze(roleBySessionId) })
}
