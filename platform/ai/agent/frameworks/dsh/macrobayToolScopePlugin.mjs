/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀的 DSH profile 插件（独立 ESM；主进程原样复制到
 * `<dshHome>/profiles/web/macrobay-tool-scope.mjs` 并在 cordis.patch.yml 里挂一行）。
 *
 * 真实 DSH 语义（2026-12-26 复核修正）：
 *  - `system-prompt/assemble` 的 waterfall 收到的只有 `{ sections, contexts, variables }`，没有 tools；
 *    工具在 waterfall 之前由 `ToolStep.capture(tools.getAll(agent))` 与 `systemPrompt.assemble` 收集。
 *  - 因此隐藏「DS Bot 自有工具」（agent.ctx.tools.register 的 own 层，`restrict` 管不到）必须走
 *    `agent.ctx.tools.setHosts(keepHost)`：在 agent 作用域选一个过滤宿主，`getAll/get` 只暴露 keep；
 *    ToolStep.capture / 下一问 assembly / 执行都经它，首问起就是 keep。`restrict({deny})` 继续处理 inherited
 *    （MCP 与 preset 工具、guidance 的 registered 查询）。
 *  - `system-prompt/assemble` 过滤 `tool:*` sections（隐藏工具的工具说明仍会被移除）。
 *  - `ctx.tools.guard` 拒绝白名单外调用（含 own 工具）；`run_code` 保留入口显式放行。
 *  - 服务一律通过 `ctx.get(...)`/`agent.ctx.get(...)` 取，不直接 `ctx.tools`（避免 Cordis "without inject" 抛错）。
 *  - 角色来源：优先 `agent.session.header.agentPreset`（`macrobay-scope-<role>`）——新段在 createSession 时就带
 *    preset，无 state 写入竞态，首问即命中；否则回退读 state.json/roster 的 live session 映射。
 *  - 未映射会话不碰；任一环节失败只记一行 `macrobay.tool-scope-failed` 并保持原状；env off 整段不注册。
 */
import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const name = 'macrobay-tool-scope'
/** 工具服务必须在插件 apply 前就绪（guard/setHosts/restrict 都经它；另用 ctx.get 取其它服务）。 */
export const inject = ['tools']

const FORBIDDEN_DENY = new Set(['run_code'])
const PRESET_PREFIX = 'macrobay-scope-'

function serviceOf(ctx, serviceName) {
  try {
    if (ctx !== null && typeof ctx === 'object' && typeof ctx.get === 'function') return ctx.get(serviceName)
    return ctx?.[serviceName]
  } catch {
    return undefined
  }
}

/** agent 作用域的过滤宿主：只把 keep 内的根条目交给 ToolStep / systemPrompt / 执行。 */
function makeKeepHost(keep) {
  let view
  return {
    include(roots) {
      view = roots
      return () => {
        if (view === roots) view = undefined
      }
    },
    register() {
      throw new Error('macrobay-tool-scope host registry has no tools of its own')
    },
    get(toolName, scope) {
      if (typeof toolName !== 'string' || !keep.has(toolName)) return undefined
      return view?.get(toolName, scope)
    },
    getAll(scope) {
      const list = view?.getAll(scope) ?? []
      return Array.isArray(list) ? list.filter((definition) => keep.has(definition?.name)) : []
    }
  }
}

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
  const loggedRoles = new Set()
  const failedKeys = new Set()
  const llmSeen = new WeakSet()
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
    emit('warn', 'macrobay-tool-scope-failed', { reason, ...extra })
  }

  const readPolicyRoles = () => {
    const parsed = readJson(policyFile)
    const roles = parsed !== null && typeof parsed === 'object' ? parsed.roles : undefined
    return roles !== null && typeof roles === 'object' ? roles : undefined
  }

  /** 新段在 createSession 时已带 agentPreset（macrobay-scope-<role>），无 state 写入竞态。 */
  const roleFromSessionPreset = (agent) => {
    const preset = agent?.session?.header?.agentPreset ?? agent?.session?.meta?.agentPreset
    if (typeof preset !== 'string' || !preset.startsWith(PRESET_PREFIX)) return undefined
    const roleId = preset.slice(PRESET_PREFIX.length)
    return roleId === '' ? undefined : roleId
  }

  /** 当前 live sessionId → role 映射（与 dshToolScopeMapping.ts 同规则的独立实现；header 无 preset 时兜底）。 */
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
      if (bot === null || typeof bot !== 'object') continue
      const roleId = roleByBot[botId]
      if (roleId === undefined) continue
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
    const sessionId = agent?.session?.id ?? agent?.id
    if (typeof sessionId !== 'string' || sessionId === '' || sessions.has(sessionId)) return
    try {
      let roleId = roleFromSessionPreset(agent)
      if (roleId === undefined) {
        const map = resolvedMap()
        if (map === undefined) {
          fail('state-unavailable', { sessionId })
          return
        }
        roleId = map.sessionRole[sessionId]
      }
      if (roleId === undefined) return
      const roles = readPolicyRoles()
      if (roles === undefined) {
        fail('policy-unavailable', { roleId, sessionId })
        return
      }
      const role = roles[roleId]
      if (role === null || typeof role !== 'object' || !Array.isArray(role.keep) || !Array.isArray(role.deny)) {
        fail('policy-role-missing', { roleId, sessionId })
        return
      }
      const keep = new Set(role.keep.filter((value) => typeof value === 'string' && value !== ''))
      const deny = role.deny.filter((value) => typeof value === 'string' && value !== '' && !FORBIDDEN_DENY.has(value))
      const toolsService = serviceOf(agent?.ctx, 'tools')
      if (toolsService === undefined) {
        fail('agent-tools-unavailable', { roleId, sessionId })
        return
      }
      const lifts = []
      let restrictOk = false
      let hostOk = false
      if (typeof toolsService.restrict === 'function') {
        try {
          const lift = toolsService.restrict({ deny })
          if (typeof lift !== 'function') throw new Error('restrict returned no disposer')
          lifts.push(lift)
          restrictOk = true
        } catch (error) {
          fail('restrict-failed', { roleId, sessionId, message: String(error?.message ?? error) })
        }
      } else {
        fail('restrict-unavailable', { roleId, sessionId })
      }
      if (typeof toolsService.setHosts === 'function') {
        try {
          const lift = toolsService.setHosts(makeKeepHost(keep))
          if (typeof lift !== 'function') throw new Error('setHosts returned no disposer')
          lifts.push(lift)
          hostOk = true
        } catch (error) {
          fail('hosts-failed', { roleId, sessionId, message: String(error?.message ?? error) })
        }
      } else {
        fail('hosts-unavailable', { roleId, sessionId })
      }
      if (!restrictOk && !hostOk) return
      sessions.set(sessionId, { roleId, keep, lifts, hostOk })
      if (!loggedRoles.has(roleId)) {
        loggedRoles.add(roleId)
        emit('info', 'macrobay.tool-scope applied', {
          role: roleId,
          deny: deny.length,
          restrict: restrictOk,
          host: hostOk
        })
      }
    } catch (error) {
      fail('apply-failed', { sessionId, message: String(error?.message ?? error) })
    }
  }

  const entryOfAgent = (agent) => {
    const sessionId = agent?.session?.id ?? agent?.id
    return typeof sessionId === 'string' ? sessions.get(sessionId) : undefined
  }

  // 每个注册步骤独立 try/catch：guard / agents.list 等任何一步失败都不能阻止其它层生效。
  try {
    ctx.on('agent/created', ({ agent }) => {
      applyAgent(agent)
    })
  } catch (error) {
    fail('register-agent-created-failed', { message: String(error?.message ?? error) })
  }
  try {
    ctx.on('agent/disposed', ({ agent }) => {
      const sessionId = agent?.session?.id ?? agent?.id
      if (typeof sessionId !== 'string') return
      const entry = sessions.get(sessionId)
      sessions.delete(sessionId)
      if (entry !== undefined) {
        for (const lift of entry.lifts ?? []) {
          try { lift() } catch { /* agent ctx 可能已经销毁 */ }
        }
      }
    })
  } catch (error) {
    fail('register-agent-disposed-failed', { message: String(error?.message ?? error) })
  }
  try {
    ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
      // 首次 assemble 再兜底解析一次（若 agent/created 时 header 无 preset 且 state 尚未记录）；tools 已在此前收集，
      // 真正挡工具由 agent/created 的 restrict + host 完成；这里只负责清掉工具说明段。
      if (entryOfAgent(context?.agent) === undefined) applyAgent(context?.agent)
      const result = await next()
      const entry = entryOfAgent(context?.agent)
      if (entry === undefined || result === null || typeof result !== 'object') return result
      if (!Array.isArray(result.sections)) return result
      const filtered = result.sections.filter((section) => {
        const sectionName = section?.name
        if (typeof sectionName !== 'string' || !sectionName.startsWith('tool:')) return true
        const suffix = sectionName.slice(5)
        if (suffix.length === 0) return true
        if (entry.keep.has(suffix)) return true
        // 共享 guidance 段：如 tool:schedule 由四把 schedule_* 共用（dsh-tool-schedule/src/index.ts），
        // 只要 keep 里有以 `${suffix}_` 开头的工具就保留该段。
        const prefix = `${suffix}_`
        for (const name of entry.keep) {
          if (typeof name === 'string' && name.startsWith(prefix)) return true
        }
        return false
      })
      return filtered.length === result.sections.length ? result : { ...result, sections: filtered }
    })
  } catch (error) {
    fail('register-assemble-failed', { message: String(error?.message ?? error) })
  }
  try {
    const rootTools = serviceOf(ctx, 'tools')
    if (typeof rootTools?.guard !== 'function') {
      fail('guard-unavailable', {})
    } else {
      rootTools.guard((exec) => {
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
    }
  } catch (error) {
    fail('guard-register-failed', { message: String(error?.message ?? error) })
  }
  try {
    // host 安装失败时的模型请求兜底：在 llm/stream 里再按 keep 过滤（正常路径 host 已收窄，不重入）。
    ctx.on('llm/stream', (options, next) => {
      try {
        const sessionId = options?.sessionId
        if (typeof sessionId !== 'string' || !Array.isArray(options.tools)) return next()
        const entry = sessions.get(sessionId)
        if (entry === undefined || entry.hostOk === true) return next()
        if (llmSeen.has(options)) return next()
        const filtered = options.tools.filter((tool) => entry.keep.has(tool?.name))
        if (filtered.length === options.tools.length) return next()
        const llm = serviceOf(ctx, 'llm')
        if (typeof llm?.stream !== 'function') return next()
        const nextOptions = { ...options, tools: filtered }
        llmSeen.add(nextOptions)
        return llm.stream(nextOptions)
      } catch (error) {
        fail('llm-filter-failed', { message: String(error?.message ?? error) })
        return next()
      }
    })
  } catch (error) {
    fail('register-llm-stream-failed', { message: String(error?.message ?? error) })
  }
  try {
    const agents = serviceOf(ctx, 'agents')
    const list = typeof agents?.list === 'function' ? agents.list() : undefined
    if (Array.isArray(list)) for (const agent of list) applyAgent(agent)
  } catch (error) {
    fail('agents-list-failed', { message: String(error?.message ?? error) })
  }
}
