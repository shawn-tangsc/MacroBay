/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 用 **ds-bot 自己的创建路径**把角色建回来（`create-bot` → 它内部 `createSession` → 用真会话 id 当 bot id）。
 *
 * 为什么必须走它的路由：ds-bot 里 **bot id 就是它的 DSH 会话 id**。我们曾经直接往 `state.json` 写
 * `session-<hex>` 伪造身份，结果界面看得见、点开永远是「这个会话暂时还打不开」——没有对应会话。
 *
 * ## 调用形态（2026-12-05 实测通过）
 *
 * ```
 * 鉴权  GET <url 带 ?token=…>（303 + Set-Cookie）→ 之后带这个 cookie
 * 调用  POST <base>/api/bot   {"endpoint":"create-bot","payload":{ name,role,color,avatar,model,instructions }}
 * 返回  {"ok":true,"value":{"id":"session-…"}}
 * 落盘  该 id 必须在 <DSH_HOME>/sessions/<workspace>/<id>/ 存在，才算成功
 * ```
 *
 * `agentPreset` **不能用**：它自己的理由是「Bot 要自带 prompt，preset 会把它替换掉」——所以人设写进
 * `instructions`，文本来自我们已有的唯一来源（角色 instructions + 共用写法 + 护栏），不手抄第二份。
 *
 * ## 三条自我约束
 *
 * 1. **一条一条建**：成功一条再下一条；任何一步失败立刻停手（不在错误状态上连发三次）。
 * 2. **幂等**：按名字比对，已有的角色一条请求都不发。
 * 3. **失败具名且不含令牌**：路由不通 / 鉴权不过 / 建会话报错 / 建完没有会话目录，四类分开。
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { BYPASS_DATA_GUARD, BYPASS_PRESETS } from './bypassEmbedPresets'
import { BYPASS_DS_BOT_MODEL } from './bypassEmbedDsBot'

/** 这一轮只建这一个；其余两条等这一条真机验过再加进清单。 */
export const ENABLED_ROSTER_IDS: readonly string[] = [
  'macro-event-analyst',
  'news-sentiment-analyst',
  'daily-brief-editor'
]

/** 建 bot 需要的全部字段（payload 形状照它的 create-bot）。 */
export type DsBotRosterPlan = {
  /** 角色 id（对应我们预置的 preset id），用于日志与清单。 */
  id: string
  name: string
  role: string
  color: string
  shape: string
  model: string
  instructions: string
}

/**
 * 人设文本 = 护栏 + 角色 instructions + 共用写法。三段都来自已有的唯一来源：
 * `BYPASS_DATA_GUARD`、`BYPASS_PRESETS[].personaPrefix`、构建期注入的共用写法。
 */
export function buildRosterInstructions(input: {
  persona: string
  sharedWriting: string
}): string {
  return [BYPASS_DATA_GUARD, input.persona, input.sharedWriting]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n')
}

/** 按清单构造 payload；id 不在 `BYPASS_PRESETS` 里就跳过（不凭空造角色）。 */
export function buildRosterPlans(input: {
  sharedWriting: string
  ids?: readonly string[]
}): DsBotRosterPlan[] {
  const ids = input.ids ?? ENABLED_ROSTER_IDS
  const plans: DsBotRosterPlan[] = []
  for (const id of ids) {
    const preset = BYPASS_PRESETS.find((candidate) => candidate.id === id)
    if (preset === undefined) continue
    plans.push({
      id,
      name: preset.name,
      role: preset.description,
      color: 'violet',
      shape: 'kitty',
      model: BYPASS_DS_BOT_MODEL,
      instructions: buildRosterInstructions({ persona: preset.personaPrefix, sharedWriting: input.sharedWriting })
    })
  }
  return plans
}

/** Chief 由 ds-bot 自建（它有真会话），我们只补人设；不许直写 state.json。 */
export const CHIEF_PRESET_ID = 'chief'

export function buildChiefInstructions(input: { sharedWriting: string }): string {
  const preset = BYPASS_PRESETS.find((candidate) => candidate.id === CHIEF_PRESET_ID)
  if (preset === undefined) return ''
  return buildRosterInstructions({ persona: preset.personaPrefix, sharedWriting: input.sharedWriting })
}

export type RosterFailureKind = 'route-unreachable' | 'auth-rejected' | 'create-failed' | 'session-missing'

export type RosterOutcome = {
  created: Array<{ id: string; botId: string }>
  skipped: string[]
  failure?: { kind: RosterFailureKind; detail: string }
}

export type RosterDeps = {
  /** 带 token 的地址（`http://127.0.0.1:<port>/?token=…`）。 */
  url: string
  plans: readonly DsBotRosterPlan[]
  /** 已有角色名（来自 bot 存档）；命中就跳过。 */
  existingNames: readonly string[]
  /** 已有 Bot 的简要（名字 + instructions），用来决定要不要补 Chief 的人设。 */
  existingBots?: ReadonlyArray<{ id: string; name: string; instructions: string }>
  /** Chief 的人设文本；不传就不碰它。 */
  chiefInstructions?: string
  fetchImpl: typeof fetch
  /** 这个 id 在会话库里存在吗（`<DSH_HOME>/sessions/…/<id>/`）。 */
  sessionExists: (botId: string) => boolean
  log?: (event: string, fields?: Record<string, unknown>) => void
}

/** 从 303 的 Set-Cookie 里取第一段 `name=value`。 */
function firstCookie(response: Response): string | null {
  const list = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  const raw = list[0] ?? response.headers.get('set-cookie') ?? ''
  const pair = raw.split(';')[0]?.trim() ?? ''
  return pair.includes('=') ? pair : null
}

/**
 * 按清单建角色。**任何一步失败就停手**并把这一类原因交回去。
 */
export async function ensureDsBotRoster(deps: RosterDeps): Promise<RosterOutcome> {
  const outcome: RosterOutcome = { created: [], skipped: [] }
  const pending = deps.plans.filter((plan) => !deps.existingNames.includes(plan.name))
  for (const plan of deps.plans) {
    if (!pending.includes(plan)) outcome.skipped.push(plan.id)
  }
  const chief = (deps.existingBots ?? []).find((bot) => bot.name === 'Chief')
  const chiefNeedsInstructions = deps.chiefInstructions !== undefined
    && chief !== undefined
    && chief.instructions.trim().length === 0
  if (pending.length === 0 && !chiefNeedsInstructions) {
    if (deps.chiefInstructions !== undefined && chief !== undefined) outcome.skipped.push('chief: instructions-present')
    return outcome
  }

  // 1) 取 cookie（鉴权那一步）
  let cookie: string | null = null
  let base: string
  try {
    const url = new URL(deps.url)
    base = url.origin
    const handshake = await deps.fetchImpl(deps.url, { method: 'GET', redirect: 'manual' })
    cookie = firstCookie(handshake)
    if (cookie === null) {
      outcome.failure = { kind: 'auth-rejected', detail: `handshake status ${handshake.status}, no session cookie` }
      return outcome
    }
  } catch (error) {
    outcome.failure = { kind: 'route-unreachable', detail: error instanceof Error ? error.message : String(error) }
    return outcome
  }

  /** 发一条 create-bot / update-bot 请求；失败就地分类并返回 null。 */
  const post = async (endpoint: string, payload: Record<string, unknown>): Promise<Response | null> => {
    try {
      return await deps.fetchImpl(`${base}/api/bot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookie as string },
        body: JSON.stringify({ endpoint, payload })
      })
    } catch (error) {
      outcome.failure = { kind: 'route-unreachable', detail: error instanceof Error ? error.message : String(error) }
      return null
    }
  }

  // 2) 一条一条建
  for (const plan of pending) {
    const response = await post('create-bot', {
      name: plan.name,
      role: plan.role,
      color: plan.color,
      avatar: { shape: plan.shape },
      model: plan.model,
      instructions: plan.instructions
    })
    if (response === null) return outcome
    if (response.status === 401 || response.status === 403) {
      outcome.failure = { kind: 'auth-rejected', detail: `create-bot status ${response.status}` }
      return outcome
    }
    if (response.status !== 200) {
      outcome.failure = { kind: 'route-unreachable', detail: `create-bot status ${response.status}` }
      return outcome
    }

    let body: { ok?: unknown; value?: { id?: unknown }; error?: { message?: unknown } }
    try {
      body = (await response.json()) as typeof body
    } catch (error) {
      outcome.failure = { kind: 'create-failed', detail: `unparsable response: ${error instanceof Error ? error.message : String(error)}` }
      return outcome
    }
    if (body.ok !== true) {
      const message = typeof body.error?.message === 'string' ? body.error.message : 'create-bot refused'
      outcome.failure = { kind: 'create-failed', detail: message }
      return outcome
    }
    const botId = typeof body.value?.id === 'string' ? body.value.id : ''
    // 建完必须真的有会话目录：没有就是「看得见点不开」的那种假货，不算成功。
    if (botId === '' || !deps.sessionExists(botId)) {
      outcome.failure = { kind: 'session-missing', detail: `bot ${botId === '' ? '(no id)' : botId} has no session directory` }
      return outcome
    }
    outcome.created.push({ id: plan.id, botId })
    deps.log?.('bypass.roster.created', { id: plan.id, botId })
  }

  // 3) Chief 由它自建，我们只补人设：走它自己的 update-bot 路由，**不直写 state.json**。
  if (deps.chiefInstructions !== undefined && chief !== undefined) {
    if (chief.instructions.trim().length > 0) {
      outcome.skipped.push('chief: instructions-present')
      return outcome
    }
    const response = await post('update-bot', { id: chief.id, instructions: deps.chiefInstructions })
    if (response === null) return outcome
    if (response.status === 401 || response.status === 403) {
      outcome.failure = { kind: 'auth-rejected', detail: `update-bot status ${response.status}` }
      return outcome
    }
    if (response.status !== 200) {
      outcome.failure = { kind: 'route-unreachable', detail: `update-bot status ${response.status}` }
      return outcome
    }
    let body: { ok?: unknown; error?: { message?: unknown } }
    try {
      body = (await response.json()) as typeof body
    } catch (error) {
      outcome.failure = { kind: 'create-failed', detail: `unparsable update-bot response: ${error instanceof Error ? error.message : String(error)}` }
      return outcome
    }
    if (body.ok !== true) {
      const message = typeof body.error?.message === 'string' ? body.error.message : 'update-bot refused'
      outcome.failure = { kind: 'create-failed', detail: message }
      return outcome
    }
    outcome.created.push({ id: 'chief:instructions', botId: 'chief' })
    deps.log?.('bypass.roster.chief-instructions', {})
  }
  return outcome
}

/** 读 bot 存档里已有的角色名字（幂等判断用）；读不到就当没有。 */
export function readBotNames(dshHome: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(join(dshHome, 'bot', 'state.json'), 'utf8')) as {
      bots?: Record<string, { name?: unknown }>
    }
    return Object.values(parsed.bots ?? {})
      .map((bot) => bot.name)
      .filter((name): name is string => typeof name === 'string')
  } catch {
    return []
  }
}

/** 这个 bot id 在会话库里有没有目录（`sessions/<workspace>/<id>/`）。 */
export function sessionDirExists(dshHome: string, sessionId: string): boolean {
  const root = join(dshHome, 'sessions')
  try {
    if (!existsSync(root)) return false
    for (const workspace of readdirSync(root, { withFileTypes: true })) {
      if (!workspace.isDirectory()) continue
      if (existsSync(join(root, workspace.name, sessionId))) return true
    }
    return false
  } catch {
    return false
  }
}
