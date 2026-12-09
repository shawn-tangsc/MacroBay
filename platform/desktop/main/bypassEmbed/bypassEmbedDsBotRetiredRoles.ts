/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * **已退役的角色**：不再注册、不再创建；已经存在的 bot 由启动期清掉（用户 2026-12-10）。
 *
 * ## 为什么名单要留在这里，而不是从预置推
 *
 * 退役是历史事实：预置里已经删掉的 id，没有第二处能推出来。所以这份表**只减不增**——
 * 只有用户明确说「某个角色不要了」时才加一条。
 *
 * ## 删的是什么
 *
 * ds-bot 的 bot id 就是会话 id，所以删 bot = 连它的会话一起归档（archive，不是删原文）。
 * 用户对这三条的原话是「没用了」，因此这里不做「只隐藏」。
 *
 * ## 幂等
 *
 * 删成功后立刻把映射里的键去掉：**第二次启动时这些键已经不存在，一条请求都不发**。
 * 这也是「不再试图删/建这三条」的判据。
 */

export type RetiredPost = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

export type RetiredRole = { id: string; name: string }

export const RETIRED_ROSTER_ROLES: readonly RetiredRole[] = Object.freeze([
  { id: 'macro-event-analyst', name: '宏观事件分析师' },
  { id: 'news-sentiment-analyst', name: '舆情分析师' },
  { id: 'daily-brief-editor', name: '每日简报编辑' }
])

export type RetiredRoleDeps = {
  bots: readonly { id: string; name: string }[]
  rosterMap: Readonly<Record<string, string>>
  post: RetiredPost
  onRosterMap?: (map: Readonly<Record<string, string>>) => void
  /** 会话目录大小（字节）；拿不到就返回 0，报告里的合计会如实写成「未统计」。 */
  sessionBytes?: (botId: string) => number | undefined
  log?: (event: string, fields?: Record<string, unknown>) => void
}

export type RetiredRoleOutcome = {
  removed: Array<{ id: string; botId: string; sessionBytes: number | undefined }>
  failed: Array<{ id: string; botId: string; detail: string }>
  failure?: { kind: 'auth-rejected' | 'route-unreachable'; detail: string }
}

type Envelope = { ok?: unknown; error?: { message?: unknown } }

export async function retireRemovedRoleBots(deps: RetiredRoleDeps): Promise<RetiredRoleOutcome> {
  const outcome: RetiredRoleOutcome = { removed: [], failed: [] }
  const map: Record<string, string> = { ...deps.rosterMap }
  let changed = false

  for (const role of RETIRED_ROSTER_ROLES) {
    /**
     * 候选 id **两路取并集**：映射里的 + 所有同名 bot。
     *
     * 只用映射会漏：真机上 `dsbot-roster.json` 里记的 id 已经对不上 state.json 里那只
     * （同一角色被重建过、映射没跟上），照着映射删会「删了个不存在的东西」，
     * 同名的那只反而留着——用户看到的就是「说了删还在这儿」。
     */
    const known = new Set(deps.bots.map((bot) => bot.id))
    const mapped = map[role.id]
    const candidates = [...new Set([
      // 映射里那只必须**真的还在**才去删：指向已不存在的 id 的请求是白打一次失败日志。
      ...(mapped !== undefined && known.has(mapped) ? [mapped] : []),
      ...deps.bots.filter((bot) => bot.name === role.name).map((bot) => bot.id)
    ])]

    if (candidates.length === 0) {
      const had = map[role.id] !== undefined
      if (had) { delete map[role.id]; changed = true }
      continue
    }

    for (const botId of candidates) {
      const bytes = deps.sessionBytes?.(botId)
      let response: Response | null
      try {
        response = await deps.post('delete-bot', { id: botId })
      } catch {
        response = null
      }
      if (response === null) {
        outcome.failure = { kind: 'route-unreachable', detail: `delete-bot(${role.id}): no response` }
        break
      }
      if (response.status === 401 || response.status === 403) {
        outcome.failure = { kind: 'auth-rejected', detail: `delete-bot(${role.id}) status ${response.status}` }
        break
      }
      let body: Envelope = {}
      try {
        body = (await response.json()) as Envelope
      } catch {
        body = {}
      }
      if (response.status !== 200 || body.ok !== true) {
        const message = typeof body.error?.message === 'string' ? body.error.message : `status ${response.status}`
        outcome.failed.push({ id: role.id, botId, detail: message })
        deps.log?.('role-retire-failed', { id: role.id, botId, detail: message })
        continue
      }
      outcome.removed.push({ id: role.id, botId, sessionBytes: bytes })
      deps.log?.('role-retired', {
        id: role.id,
        botId,
        ...(bytes === undefined ? {} : { sessionBytes: bytes })
      })
    }
    // 映射键一律去掉：哪怕这一轮某只没删掉，也不许下次再按旧 id 重试（同名那只已经单独处理过）。
    if (map[role.id] !== undefined) {
      delete map[role.id]
      changed = true
    }
    if (outcome.failure !== undefined) break
  }

  if (changed) deps.onRosterMap?.({ ...map })
  deps.log?.('role-retire-done', {
    removed: outcome.removed.length,
    failed: outcome.failed.length,
    ...(outcome.removed.some((row) => row.sessionBytes !== undefined)
      ? { sessionBytes: outcome.removed.reduce((sum, row) => sum + (row.sessionBytes ?? 0), 0) }
      : {})
  })
  return outcome
}
