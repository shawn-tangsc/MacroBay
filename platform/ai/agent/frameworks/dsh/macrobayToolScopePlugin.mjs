/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期的 DSH profile 插件（独立 ESM；主进程原样复制到
 * `<dshHome>/profiles/web/macrobay-tool-scope.mjs` 并在 cordis.patch.yml 里挂一行）。
 *
 * 三层收窄（定稿 v2，docs-private/04-agent-platform/tool-scope-phase1-2026-12-26.md）：
 *  1. `agent.ctx.tools.restrict({ deny })`：只处理 inherited（MCP 与 preset 提供的工具）；
 *  2. `system-prompt/assemble` waterfall 过滤最终 `assembled.tools` 与 `tool:*` sections：
 *     DS Bot 通过 `agent.ctx.tools.register` 注册的自有工具不受 restrict 影响，必须在这里挡；
 *  3. `ctx.tools.guard`：白名单外的调用直接拒绝（与 DS Bot 自己的 guard 取交集）。
 *
 * 映射每次 `agent/created` 现读 state.json / dsbot-roster.json 解析（换段后的新 sessionId、
 * 群成员会话、房间 relay、后台任务都在表里），不复用启动时静态快照。未映射会话不碰。
 *
 * 失败只记一行 `macrobay.tool-scope-failed`、该会话保持原状，不向 Cordis 抛错。
 * env `MACROBAY_TOOL_SCOPE=off` 时整段不注册（主进程同时会撤块并清回 agentPreset）。
 */
import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const name = 'macrobay-tool-scope'

const FORBIDDEN_DENY = new Set(['run_code'])

export function apply(ctx, config = {}) {
  if (process.env.MACROBAY_TOOL_SCOPE === 'off') return
  if (config.enabled === false) return
  const dshHome = typeof config.dshHome === 'string' && config.dshHome.trim() !== ''
    ? config.dshHome
    : process.env.DSH_HOME
  const profile = typeof config.profile === 'string' && config.profile.trim() !== '' ? config.profile : 'web'
  const policyFile = typeof config.policyFile === 'string' && config.policyFile.trim() !== ''
    ? config.policyFile
    : join(dshHome ?? '', 'profiles', profile, 'macrobay-tool-scope.json')
  const stateFile = join(dshHome ?? '', 'bot', 'state.json')
  const rosterFile = typeof config.rosterFile === 'string' && config.rosterFile.trim() !== ''
    ? config.rosterFile
    : join(dirname(dshHome ?? ''), 'dsbot-roster.json')
  const chiefName = typeof config.chiefName === 'string' && config.chiefName !== '' ? config.chiefName : '小道童一卦'
  const channelBotName = typeof config.channelBotName === 'string' && config.channelBotName !== ''
    ? config.channelBotName
    : '祖师爷'
  const appLogFile = typeof config.appLogFile === 'string' && config.appLogFile.trim() !== '' ? config.appLogFile : undefined
  const sessions = new Map()
  const restricted = new Set()
  const loggedRoles = new Set()
  const failedKeys = new Set()
  let mapCache
  const fileStamp = (path) => {
    try {
      const stat = statSync(path)
      return `${stat.mtimeMs}:${stat.size}`
    } catch {
      return 'missing'
    }
  }

  const readJson = (path) => {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      return undefined
    }
  }
  const emit = (level, event, fields) => {
    const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })
    try {
      if (appLogFile !== undefined) appendFileSync(appLogFile, `${line}\n`)
    } catch {
      /* 日志只是观察口，写不进去不影响收窄 */
    }
    try {
      console.log(line)
    } catch {
      /* ignore */
    }
  }
  const fail = (reason, extra = {}) => {
    const key = `${reason}\u0000${extra.roleId ?? ''}\u0000${extra.sessionId ?? ''}`
    if (failedKeys.has(key)) return
    failedKeys.add(key)
    emit('warn', 'macrobay.tool-scope-failed', { reason, ...extra })
  }

  const readPolicyRoles = () => {
    const parsed = readJson(policyFile)
    const roles = parsed !== null && typeof parsed === 'object' ? parsed.roles : undefined
    return roles !== null && typeof roles === 'object' ? roles : undefined
  }

  /** 当前 live sessionId → role 映射（与 dshToolScopeMapping.ts 同规则的独立实现）。 */
  const resolvedMap = () => {
    const stamp = `${fileStamp(stateFile)}|${fileStamp(rosterFile)}`
    if (mapCache !== undefined && mapCache.stamp === stamp) return mapCache.map
    const state = readJson(stateFile)
    if (state === null || typeof state !== 'object') {
      mapCache = { stamp, map: undefined }
      return undefined
    }
    const roster = readJson(rosterFile)
    const rosterBots = roster !== null && typeof roster === 'object' ? roster.bots : undefined
    const roleByBot = {}
    if (rosterBots !== null && typeof rosterBots === 'object') {
      for (const [roleId, botId] of Object.entries(rosterBots)) {
        if (typeof botId === 'string' && botId !== '') roleByBot[botId] = roleId
      }
    }
    if (Array.isArray(state.mainBotIds)) {
      for (const botId of state.mainBotIds) if (typeof botId === 'string' && botId !== '') roleByBot[botId] = 'chief'
    }
    const bots = state.bots !== null && typeof state.bots === 'object' ? state.bots : {}
    for (const [botId, bot] of Object.entries(bots)) {
      if (bot === null || typeof bot !== 'object') continue
      if (bot.name === channelBotName) roleByBot[botId] = 'channel-bot'
      if (bot.name === chiefName && roleByBot[botId] === undefined) roleByBot[botId] = 'chief'
    }
    const sessionRole = {}
    const add = (sessionId, roleId) => {
      if (typeof sessionId === 'string' && sessionId !== '') sessionRole[sessionId] = roleId
    }
    const addSegments = (segments, roleId) => {
      if (!Array.isArray(segments)) return
      for (const segment of segments) add(segment?.sessionId, roleId)
    }
    for (const [botId, bot] of Object.entries(bots)) {
      const roleId = roleByBot[botId]
      if (roleId === undefined || bot === null || typeof bot !== 'object') continue
      add(bot.sessionId, roleId)
      addSegments(bot.segments, roleId)
      for (const task of Array.isArray(bot.tasks) ? bot.tasks : []) {
        add(task?.sessionId, roleId)
        addSegments(task?.segments, roleId)
        addSegments(task?.inheritedSegments, roleId)
      }
    }
    const rooms = state.rooms !== null && typeof state.rooms === 'object' ? state.rooms : {}
    for (const room of Object.values(rooms)) {
      if (room === null || typeof room !== 'object') continue
      const roomSessions = room.sessions !== null && typeof room.sessions === 'object' ? room.sessions : {}
      for (const [botId, sessionId] of Object.entries(roomSessions)) {
        const roleId = roleByBot[botId]
        if (roleId !== undefined) add(sessionId, roleId)
      }
      const roomSegments = room.segments !== null && typeof room.segments === 'object' ? room.segments : {}
      for (const [botId, segments] of Object.entries(roomSegments)) {
        const roleId = roleByBot[botId]
        if (roleId === undefined) continue
        if (Array.isArray(segments)) addSegments(segments, roleId)
        else add(segments?.sessionId, roleId)
      }
      add(room.id, 'group-relay')
      add(room.sessionId, 'group-relay')
      addSegments(room.parts, 'group-relay')
    }
    const map = { roleByBot, sessionRole }
    mapCache = { stamp, map }
    return map
  }

  const applyAgent = (agent) => {
    try {
      const sessionId = agent?.session?.id ?? agent?.id
      if (typeof sessionId !== 'string' || sessionId === '' || sessions.has(sessionId)) return
      const map = resolvedMap()
      if (map === undefined) {
        fail('state-unavailable', { sessionId })
        return
      }
      const roleId = map.sessionRole[sessionId]
      if (roleId === undefined) return
      const roles = readPolicyRoles()
      if (roles === undefined) {
        fail('policy-unavailable', { roleId, sessionId })
        return
      }
      const entry = roles[roleId]
      if (entry === null || typeof entry !== 'object' || !Array.isArray(entry.keep) || !Array.isArray(entry.deny)) {
        fail('policy-role-missing', { roleId, sessionId })
        return
      }
      const keep = new Set(entry.keep.filter((value) => typeof value === 'string' && value !== ''))
      const deny = entry.deny.filter((value) => typeof value === 'string' && value !== '' && !FORBIDDEN_DENY.has(value))
      if (restricted.has(sessionId)) return
      try {
        const tools = agent?.ctx?.tools
        if (typeof tools?.restrict !== 'function') throw new Error('agent tools.restrict missing')
        const lift = tools.restrict({ deny })
        if (typeof lift !== 'function') throw new Error('agent tools.restrict returned no disposer')
      } catch (error) {
        fail('restrict-failed', { roleId, sessionId, message: String(error?.message ?? error) })
        return
      }
      restricted.add(sessionId)
      sessions.set(sessionId, { roleId, keep })
      if (!loggedRoles.has(roleId)) {
        loggedRoles.add(roleId)
        emit('info', 'macrobay.tool-scope applied', { role: roleId, deny: deny.length })
      }
    } catch (error) {
      fail('apply-failed', { sessionId: String(agent?.session?.id ?? ''), message: String(error?.message ?? error) })
    }
  }

  const entryOfAgent = (agent) => {
    const sessionId = agent?.session?.id ?? agent?.id
    return typeof sessionId === 'string' ? sessions.get(sessionId) : undefined
  }

  try {
    ctx.on('agent/created', ({ agent }) => {
      applyAgent(agent)
    })
    ctx.on('agent/disposed', ({ agent }) => {
      const sessionId = agent?.session?.id ?? agent?.id
      if (typeof sessionId === 'string') {
        sessions.delete(sessionId)
        restricted.delete(sessionId)
      }
    })
    ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
      // 新段刚建出来时 agent/created 可能早于 state.json 记录新 sessionId（DS Bot 先 createSession
      // 再 publish/save）。第一次 prompt assembly 前再解析一次，把这个窗口补上；仍未映射则原样放行。
      if (entryOfAgent(context?.agent) === undefined) applyAgent(context?.agent)
      const result = await next()
      const entry = entryOfAgent(context?.agent)
      if (entry === undefined || result === null || typeof result !== 'object') return result
      let changed = false
      let tools = result.tools
      let sections = result.sections
      if (Array.isArray(tools)) {
        const filtered = tools.filter((tool) => entry.keep.has(tool?.name))
        if (filtered.length !== tools.length) {
          tools = filtered
          changed = true
        }
      }
      if (Array.isArray(sections)) {
        const filtered = sections.filter((section) => {
          const sectionName = section?.name
          if (typeof sectionName !== 'string' || !sectionName.startsWith('tool:')) return true
          return entry.keep.has(sectionName.slice(5))
        })
        if (filtered.length !== sections.length) {
          sections = filtered
          changed = true
        }
      }
      return changed
        ? {
            ...result,
            ...(Array.isArray(tools) ? { tools } : {}),
            ...(Array.isArray(sections) ? { sections } : {})
          }
        : result
    })
    if (typeof ctx.tools?.guard === 'function') {
      ctx.tools.guard((exec) => {
        let entry = entryOfAgent(exec?.agent)
        if (entry === undefined) {
          applyAgent(exec?.agent)
          entry = entryOfAgent(exec?.agent)
        }
        if (entry === undefined) return undefined
        const toolName = exec?.name
        if (typeof toolName !== 'string') return undefined
        // run_code 是 DSH 保留的 PTC 程序入口：永远不进 deny；guard 也显式放行，防将来 PTC 误伤。
        if (toolName === 'run_code') return undefined
        if (entry.keep.has(toolName)) return undefined
        return `Tool "${toolName}" is not allowed for this role.`
      })
    } else {
      fail('guard-unavailable', {})
    }
    const agents = ctx.get?.('agents')?.list?.()
    if (Array.isArray(agents)) for (const agent of agents) applyAgent(agent)
  } catch (error) {
    fail('register-failed', { message: String(error?.message ?? error) })
  }
}
