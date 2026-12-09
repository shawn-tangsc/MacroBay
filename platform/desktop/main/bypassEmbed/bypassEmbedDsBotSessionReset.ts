/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 启动时把**产品智能体**的会话重置成新的（用户 2026-12-10：每次应用启动清一遍，断掉旧写法被学走）。
 *
 * ## 为什么是「删 bot + 按预置重建」
 *
 * ds-bot 的 bot id 就是会话 id，而且**没有 session/new**（`parts.js` 只有溢出恢复的 `new-part`）。
 * 所以「清空某只 bot 的会话」今天只有一条正规路：删掉它，再按同一份预置建一只——
 * 新 bot、新会话、新记忆。改它 `sessions/` 下的目录属于盖它存储，升级即失效，这里不做。
 *
 * ## 只清产品智能体
 *
 * 名单来自 roster 的 `plans`（构建期从产品的 `agents[]` 渲染成预置，这里不手写任何 id）。
 * 小道童一卦（Main Bot，ds-bot 拒绝删）、祖师爷（频道应答）、自检·系统 都不在 `plans` 里，
 * 因此天然不会被碰到——这是「只清产品 agent」的判据本身，不是额外名单。
 *
 * ## 保留读者自己的东西
 *
 * 清的是会话历史，不是读者给角色起的名/换的图：重建沿用**当前名字**与**当前图片头像**。
 *
 * ## 失败语义
 *
 * 单条失败只记并继续（别的角色照清）；401/403 才整体停手（后面全都用不了）。
 * 删成功但建失败 → 这一轮该角色没有 bot，记 `delete-succeeded-create-failed`，
 * 下一轮 roster 会按「缺就建」补齐。
 */

import type { DsBotRosterPlan } from './bypassEmbedDsBotRoster'

export type SessionResetPost = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

export type SessionResetBotFacts = {
  id: string
  name: string
  avatarImage?: string
  avatarShape?: string
}

export type SessionResetDeps = {
  plans: readonly DsBotRosterPlan[]
  bots: readonly SessionResetBotFacts[]
  rosterMap: Readonly<Record<string, string>>
  post: SessionResetPost
  /** 建完必须真的有会话目录：没有就是「看得见点不开」的假货，不算成功。 */
  sessionExists: (botId: string) => boolean
  onRosterMap?: (map: Readonly<Record<string, string>>) => void
  log?: (event: string, fields?: Record<string, unknown>) => void
}

export type SessionResetFailureKind =
  | 'delete-failed'
  | 'delete-succeeded-create-failed'
  | 'create-failed'
  | 'session-missing'
  | 'avatar-failed'

export type SessionResetOutcome = {
  reset: Array<{ id: string; from: string; to: string; keptName: boolean; keptAvatar: boolean }>
  failed: Array<{ id: string; kind: SessionResetFailureKind; detail: string }>
  /** 鉴权/路由失败：整体停手，后面的动作一条都不再发。 */
  failure?: { kind: 'auth-rejected' | 'route-unreachable'; detail: string }
}

type Envelope = { ok?: unknown; value?: { id?: unknown }; error?: { message?: unknown } }

export async function resetProductBotSessions(deps: SessionResetDeps): Promise<SessionResetOutcome> {  const outcome: SessionResetOutcome = { reset: [], failed: [] }
  const map: Record<string, string> = { ...deps.rosterMap }
  let mapChanged = false

  const fail = (kind: SessionResetFailureKind, id: string, detail: string): void => {
    outcome.failed.push({ id, kind, detail })
    deps.log?.('bypass-embed.session-reset-failed', { id, kind, detail })
  }

  /** 发一条请求；只有路由/鉴权失败才整体停手，其余就地分类。 */
  const send = async (
    endpoint: string,
    payload: Record<string, unknown>
  ): Promise<{ ok: true; response: Response } | { ok: false; retryable: boolean; detail: string }> => {
    const response = await deps.post(endpoint, payload)
    if (response === null) {
      outcome.failure = { kind: 'route-unreachable', detail: `${endpoint}: no response` }
      return { ok: false, retryable: false, detail: 'no response' }
    }
    if (response.status === 401 || response.status === 403) {
      outcome.failure = { kind: 'auth-rejected', detail: `${endpoint} status ${response.status}` }
      return { ok: false, retryable: false, detail: `status ${response.status}` }
    }
    if (response.status !== 200) return { ok: false, retryable: true, detail: `status ${response.status}` }
    return { ok: true, response }
  }

  const bodyOf = async (response: Response): Promise<Envelope> => {
    try {
      return (await response.json()) as Envelope
    } catch {
      return {}
    }
  }

  for (const plan of deps.plans) {
    // 认人按 bot id（映射）优先，退回按名字——与 roster 的幂等口径一致。
    const knownId = map[plan.id]
    const bot = deps.bots.find((candidate) => candidate.id === knownId)
      ?? deps.bots.find((candidate) => candidate.name === plan.name)
      ?? deps.bots.find((candidate) => candidate.id === knownId)
    if (bot === undefined) {
      // 还没有这只 bot（首次安装）：没有历史要清，记一条事实，不是失败。
      deps.log?.('bypass-embed.session-reset-absent', { id: plan.id })
      continue
    }

    // 读者改过的名字/头像照旧带走：清会话不该顺手把名字改回去。
    const keptName = bot.name !== plan.name ? bot.name : plan.name
    const keptAvatar = bot.avatarImage

    const deleted = await send('delete-bot', { id: bot.id })
    if (!deleted.ok) {
      if (!deleted.retryable) return outcome
      fail('delete-failed', plan.id, deleted.detail)
      continue
    }
    const deletedBody = await bodyOf(deleted.response)
    if (deletedBody.ok !== true) {
      const message = typeof deletedBody.error?.message === 'string' ? deletedBody.error.message : 'delete-bot refused'
      fail('delete-failed', plan.id, message)
      continue
    }

    const created = await send('create-bot', {
      name: keptName,
      role: plan.role,
      color: plan.color,
      avatar: { shape: plan.shape },
      model: plan.model,
      instructions: plan.instructions
    })
    if (!created.ok) {
      if (!created.retryable) return outcome
      fail('delete-succeeded-create-failed', plan.id, created.detail)
      continue
    }
    const createdBody = await bodyOf(created.response)
    if (createdBody.ok !== true) {
      const message = typeof createdBody.error?.message === 'string' ? createdBody.error.message : 'create-bot refused'
      fail('delete-succeeded-create-failed', plan.id, message)
      continue
    }
    const botId = typeof createdBody.value?.id === 'string' ? createdBody.value.id : ''
    if (botId === '' || !deps.sessionExists(botId)) {
      // 建出来但没有会话目录 = 点不开，按假货处理（roster 下一轮会补）。
      fail('session-missing', plan.id, botId === '' ? 'no id' : `${botId} has no session directory`)
      continue
    }

    if (keptAvatar !== undefined && keptAvatar !== '') {
      const avatar = await send('update-bot', { id: botId, avatar: { image: keptAvatar } })
      if (!avatar.ok) {
        if (!avatar.retryable) return outcome
        // 头像没写回不影响「会话已清干净」，但读者会看见头像换了，必须留痕。
        fail('avatar-failed', plan.id, avatar.detail)
      }
    }

    map[plan.id] = botId
    mapChanged = true
    deps.onRosterMap?.({ ...map })
    outcome.reset.push({
      id: plan.id,
      from: bot.id,
      to: botId,
      keptName: keptName !== plan.name,
      keptAvatar: keptAvatar !== undefined && keptAvatar !== ''
    })
    deps.log?.('bypass-embed.session-reset', {
      id: plan.id,
      from: bot.id,
      to: botId,
      keptName: keptName !== plan.name,
      keptAvatar: keptAvatar !== undefined && keptAvatar !== ''
    })
  }

  if (mapChanged) deps.onRosterMap?.({ ...map })
  deps.log?.('bypass-embed.session-reset-done', {
    reset: outcome.reset.length,
    failed: outcome.failed.length,
    ...(outcome.failure === undefined ? {} : { failure: outcome.failure.kind })
  })
  return outcome
}

/** roster 入参里重置要用的那几项（`buildRosterRunInput` 已经备齐，不另读一遍盘）。 */
export type SessionResetInputs = {
  url: string
  plans: readonly DsBotRosterPlan[]
  existingBots: readonly SessionResetBotFacts[]
  rosterMap: Readonly<Record<string, string>>
  onRosterMap?: (map: Readonly<Record<string, string>>) => void
  sessionExists: (botId: string) => boolean
  fetchImpl: typeof fetch
}

/**
 * 同一条握手（跟随重定向、让 cookie 罐收票）+ 一个 `/api/bot` 的 POST。
 *
 * 为什么单独抽出来：启动期要连做两件事（先退役旧角色、再重置会话），它们必须共用同一条握手——
 * 各握一次会把 cookie 罐在同一秒里叠两遍，而 431 就是这么攒出来的。
 */
export async function createDshBotPost(input: { url: string; fetchImpl: typeof fetch }): Promise<
  | { ok: true; post: SessionResetPost }
  | { ok: false; kind: 'auth-rejected' | 'route-unreachable'; detail: string }
> {
  let base: string
  try {
    base = new URL(input.url).origin
    const handshake = await input.fetchImpl(input.url, { method: 'GET' })
    if (!handshake.ok) {
      return { ok: false, kind: 'auth-rejected', detail: `handshake ${handshake.status}` }
    }
  } catch (error) {
    return { ok: false, kind: 'route-unreachable', detail: error instanceof Error ? error.message : String(error) }
  }
  return {
    ok: true,
    post: async (endpoint, payload) => {
      try {
        return await input.fetchImpl(`${base}/api/bot`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint, payload })
        })
      } catch {
        return null
      }
    }
  }
}

/**
 * 接线的上一层：同一条握手，再逐只重置。
 *
 * 握手失败记一条具名日志就返回——**不阻塞启动**（用户 2026-12-10 第 3 条）；
 * 这时 roster 自己会再握手一次并按老路径处理，读者看不到「卡在启动」。
 */
export async function resetProductBotSessionsFromRoster(
  inputs: SessionResetInputs,
  log?: (event: string, fields?: Record<string, unknown>) => void
): Promise<SessionResetOutcome> {
  const poster = await createDshBotPost({ url: inputs.url, fetchImpl: inputs.fetchImpl })
  if (!poster.ok) {
    log?.('session-reset-failed', { kind: 'handshake', detail: poster.detail })
    return { reset: [], failed: [], failure: poster }
  }
  return await resetProductBotSessions({
    plans: inputs.plans,
    bots: inputs.existingBots,
    rosterMap: inputs.rosterMap,
    post: poster.post,
    sessionExists: inputs.sessionExists,
    ...(inputs.onRosterMap === undefined ? {} : { onRosterMap: inputs.onRosterMap }),
    ...(log === undefined ? {} : { log })
  })
}
