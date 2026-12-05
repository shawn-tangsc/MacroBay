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

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  AVATAR_DATA_URL_LIMIT,
  decideAvatarUpgrade,
  readRosterAvatarImage,
  type AvatarUpgradeDecision
} from './bypassEmbedDsBotAvatars'
import {
  readBotNames,
  readRosterMap,
  rosterMapPath,
  sessionDirExists,
  writeRosterMap,
  type RosterMap
} from './bypassEmbedDsBotState'

export { AVATAR_DATA_URL_LIMIT, decideAvatarUpgrade, readRosterAvatarImage, type AvatarUpgradeDecision }
export { readBotNames, readRosterMap, rosterMapPath, sessionDirExists, writeRosterMap, type RosterMap }

import { BYPASS_DATA_GUARD, BYPASS_PRESETS } from './bypassEmbedPresets'
import { BYPASS_DS_BOT_MODEL } from './bypassEmbedDsBot'

/**
 * 名单 = 手写的三条（用户 2026-12-05 要求保留）＋ 十二生肖（跟着 `BYPASS_PRESETS` 里的生成部分走，
 * 不在平台另写一份名单）。用户 2026-12-05：重启后「AI（直连）」里应能看到 12 个生肖角色 + 原来那几条。
 */
export const HAND_WRITTEN_ROSTER_IDS: readonly string[] = [
  'macro-event-analyst',
  'news-sentiment-analyst',
  'daily-brief-editor'
]

/**
 * 这一轮只启用子鼠 / 猪 / 鸡（用户原话，没说要 12 个）。**一行放回 12 个**：把这个数组换成
 * `BYPASS_PRESETS.filter((p) => p.id.startsWith('zodiac-')).map((p) => p.id)`。十二行表与另九份 skill 不动。
 */
export const ENABLED_ZODIAC_IDS: readonly string[] = ['zodiac-rat', 'zodiac-pig', 'zodiac-rooster']

export const ENABLED_ROSTER_IDS: readonly string[] = [
  ...HAND_WRITTEN_ROSTER_IDS,
  ...ENABLED_ZODIAC_IDS
]

/** 建 bot 需要的全部字段（payload 形状照它的 create-bot）。 */
export type DsBotRosterPlan = {
  /** 角色 id（对应我们预置的 preset id），用于日志与清单。 */
  id: string
  name: string
  role: string
  color: string
  shape: string
  /** 有图片头像时用它（data URL）；没有就退回 shape。 */
  avatarImage?: string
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
      ...((image) => (image === undefined ? {} : { avatarImage: image }))(readRosterAvatarImage(id)),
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

export type RosterFailureKind = 'route-unreachable' | 'auth-rejected' | 'create-failed' | 'session-missing' | 'avatar-too-large'

/**
 * 我们早期错误写进 Bot 的 agentPreset（ds-bot 不许 Bot 用 preset，设置页会报「这个预设无法启动」）。
 * 只在值仍等于它时才清掉——用户自己选过的 preset 不能动。
 */
export const LEGACY_AGENT_PRESET = 'chief'

export type RosterOutcome = {
  created: Array<{ id: string; botId: string }>
  skipped: string[]
  /** 致命失败（鉴权/路由）：后面的动作全都用不了，停手。 */
  failure?: { kind: RosterFailureKind; detail: string }
  /** 单条失败：不影响其它动作继续（例如「already exists」）。 */
  partialFailures?: Array<{ id: string; kind: RosterFailureKind; detail: string }>
}

export type RosterDeps = {
  /** 带 token 的地址（`http://127.0.0.1:<port>/?token=…`）。 */
  url: string
  plans: readonly DsBotRosterPlan[]
  /** 已有角色名（来自 bot 存档）；命中就跳过。 */
  existingNames: readonly string[]
  /** 名单 → bot id 的映射（按 id 认人，改名不会重复建）。 */
  rosterMap?: RosterMap
  /** 写回映射表（新建/认领后调用）。 */
  onRosterMap?: (map: RosterMap) => void
  /** Chief 的新显示名；只有当前名仍是旧名时才改（用户自己改过的不动）。 */
  chiefRename?: { from: string; to: string }
  /** 已有 Bot 的简要（名字 + instructions），用来决定要不要补 Chief 的人设。 */
  existingBots?: ReadonlyArray<{
    id: string
    name: string
    instructions: string
    avatarImage?: string
    avatarShape?: string
    agentPreset?: string
  }>
  /** Chief 的人设文本；不传就不碰它。 */
  chiefInstructions?: string
  /**
   * Chief 的头像（`data:image/jpeg;base64,…`）。只在**没有**或**等于这一张**时写；
   * 用户自己换过的不覆盖。超 160,000 字符直接具名失败，不截断。
   */
  chiefAvatar?: { dataUrl: string }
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
  // **按 bot id 认人，不按显示名**：用户改了名也不该再建一个。
  deps.log?.('bypass.roster.inputs', {
    existingNames: [...deps.existingNames],
    existingBots: (deps.existingBots ?? []).map((bot) => `${bot.name}:${bot.id}`),
    mapKeys: Object.keys(deps.rosterMap ?? {})
  })
  const map: RosterMap = { ...(deps.rosterMap ?? {}) }
  const existing = deps.existingBots ?? []
  const pending = deps.plans.filter((plan) => {
    const knownId = map[plan.id]
    if (knownId !== undefined && existing.some((bot) => bot.id === knownId)) return false
    const byName = existing.find((bot) => bot.name === plan.name)
    if (byName !== undefined) {
      map[plan.id] = byName.id
      return false
    }
    return true
  })
  for (const plan of deps.plans) {
    if (!pending.includes(plan)) outcome.skipped.push(plan.id)
  }
  if (deps.existingBots === undefined) {
    // 接线漏传时 Chief 会被整段跳过（改名/人设/头像/清预设都不生效）。2026-12-05 真机就是这样，
    // 三条角色都建出来了、Chief 四件事一件没做——静默跳过是最难查的一种。
    deps.log?.('bypass.roster.missing-existing-bots', { note: 'chief 的四件事都会被跳过' })
  }
  const chief = (deps.existingBots ?? []).find((bot) => bot.name === 'Chief')
  const chiefNeedsInstructions = deps.chiefInstructions !== undefined
    && chief !== undefined
    && chief.instructions.trim().length === 0
  const chiefNeedsAvatar = deps.chiefAvatar !== undefined
    && chief !== undefined
    && (chief.avatarImage ?? '') !== deps.chiefAvatar.dataUrl
  const chiefNeedsPresetClean = chief !== undefined && chief.agentPreset === LEGACY_AGENT_PRESET
  const chiefNeedsRename = deps.chiefRename !== undefined
    && chief !== undefined
    && chief.name === deps.chiefRename.from
  // 已有 bot 里「还缺图片头像」的也算有待办——否则会被下面的提前返回吞掉（2026-12-05 实测）。
  const hasAvatarUpgrade = deps.plans.some((plan) => {
    if (plan.avatarImage === undefined) return false
    const id = map[plan.id]
    const bot = existing.find((candidate) => candidate.id === id || candidate.name === plan.name)
    if (bot === undefined) return false
    if (bot.avatarImage !== undefined && bot.avatarImage !== '') return false
    return bot.avatarShape === undefined || bot.avatarShape === plan.shape
  })
  if (pending.length === 0 && !chiefNeedsInstructions && !chiefNeedsAvatar && !chiefNeedsRename && !chiefNeedsPresetClean && !hasAvatarUpgrade) {
    if (deps.chiefInstructions !== undefined && chief !== undefined) outcome.skipped.push('chief: instructions-present')
    if (deps.chiefAvatar !== undefined && chief !== undefined) outcome.skipped.push('chief: avatar-current')
    if (deps.chiefRename !== undefined && chief !== undefined) outcome.skipped.push('chief: name-present')
    // 图片头像这一档即使没有动作也要说明为什么跳过（否则日志里看不出「用户换过」）。
    for (const plan of deps.plans) {
      const decision = decideAvatarUpgrade({ plan, bots: existing, rosterMap: map })
      if (decision.action === 'skip') outcome.skipped.push(`${plan.id}: ${decision.reason}`)
    }
    return outcome
  }

  // 1) 取 cookie（鉴权那一步）
  let cookie: string | null = null
  let base: string
  try {
    const url = new URL(deps.url)
    base = url.origin
    // **不要 `redirect: 'manual'`**：Electron 的 net.fetch（getPlatformFetch）在 manual 模式会取消
    // 重定向（真机日志：`Redirect was cancelled`），303 + Set-Cookie 根本拿不到 → 每次都判死。
    // 改成跟随重定向，让 Chromium 的 cookie 罐自己收下会话票据，后续同源 POST 自动带上。
    const handshake = await deps.fetchImpl(deps.url, { method: 'GET' })
    if (!handshake.ok) {
      outcome.failure = { kind: 'auth-rejected', detail: `handshake status ${handshake.status}` }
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
        headers: { 'content-type': 'application/json' },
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
    // 单条失败（例如「already exists」）**不许拖停后面的动作**：角色三条与 Chief 四步互不依赖，
    // 2026-12-05 就是这里 return 导致 Chief 永远轮不到。只有鉴权/路由失败才整体停手（后面全用不了）。

    let body: { ok?: unknown; value?: { id?: unknown }; error?: { message?: unknown } }
    try {
      body = (await response.json()) as typeof body
    } catch (error) {
      outcome.failure = { kind: 'create-failed', detail: `unparsable response: ${error instanceof Error ? error.message : String(error)}` }
      return outcome
    }
    if (body.ok !== true) {
      const message = typeof body.error?.message === 'string' ? body.error.message : 'create-bot refused'
      outcome.partialFailures = [...(outcome.partialFailures ?? []), { id: plan.id, kind: 'create-failed', detail: message }]
      deps.log?.('bypass.roster.partial-failure', { id: plan.id, detail: message })
      continue
    }
    const botId = typeof body.value?.id === 'string' ? body.value.id : ''
    // 建完必须真的有会话目录：没有就是「看得见点不开」的那种假货，不算成功。
    if (botId === '' || !deps.sessionExists(botId)) {
      const detail = `bot ${botId === '' ? '(no id)' : botId} has no session directory`
      outcome.partialFailures = [...(outcome.partialFailures ?? []), { id: plan.id, kind: 'session-missing', detail }]
      deps.log?.('bypass.roster.partial-failure', { id: plan.id, kind: 'session-missing' })
      continue
    }
    outcome.created.push({ id: plan.id, botId })
    map[plan.id] = botId
    deps.onRosterMap?.({ ...map })
    deps.log?.('bypass.roster.created', { id: plan.id, botId })
  }


  // 2.5) 已有 bot 补「图片头像」：**只在我们创建、且当前仍是我们写的那个图形时**替换。
  //      判据（防覆盖用户）：当前没有 image、且 shape 等于 plan.shape（我们建它时写的就是它）。
  //      用户在它设置里换过形状/换过图 → 一律不动，记 skipped。
  for (const plan of deps.plans) {
    const decision = decideAvatarUpgrade({ plan, bots: existing, rosterMap: map })
    if (decision.action === 'none') continue
    if (decision.action === 'skip') {
      outcome.skipped.push(`${plan.id}: ${decision.reason}`)
      continue
    }
    const bot = { id: decision.botId }
    const avatarImage = plan.avatarImage as string
    if (avatarImage.length > AVATAR_DATA_URL_LIMIT) {
      outcome.partialFailures = [...(outcome.partialFailures ?? []), { id: plan.id, kind: 'avatar-too-large', detail: `avatar-too-large: ${avatarImage.length}` }]
      continue
    }
    const response = await post('update-bot', { id: bot.id, avatar: { image: avatarImage } })
    if (response === null) return outcome
    if (response.status === 401 || response.status === 403) {
      outcome.failure = { kind: 'auth-rejected', detail: `update-bot(avatar) status ${response.status}` }
      return outcome
    }
    if (response.status !== 200) {
      outcome.failure = { kind: 'route-unreachable', detail: `update-bot(avatar) status ${response.status}` }
      return outcome
    }
    const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
    if (body.ok !== true) {
      outcome.partialFailures = [...(outcome.partialFailures ?? []), { id: plan.id, kind: 'create-failed', detail: 'update-bot(avatar) refused' }]
      continue
    }
    outcome.created.push({ id: `${plan.id}:avatar`, botId: bot.id })
    deps.log?.('bypass.roster.avatar-image', { id: plan.id })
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

  // 4) Chief 的头像：同样走 update-bot，不直写存档。三条边界写在用例里。
  if (deps.chiefAvatar !== undefined && chief !== undefined) {
    const url = deps.chiefAvatar.dataUrl
    if (url.length > AVATAR_DATA_URL_LIMIT) {
      outcome.failure = { kind: 'avatar-too-large', detail: `avatar-too-large: ${url.length}` }
      return outcome
    }
    const current = chief.avatarImage ?? ''
    if (current === url) {
      outcome.skipped.push('chief: avatar-current')
    } else if (current !== '') {
      // 用户自己换过：不覆盖，只记事实。
      outcome.skipped.push('chief: avatar-present')
    } else {
      const response = await post('update-bot', { id: chief.id, avatar: { image: url } })
      if (response === null) return outcome
      if (response.status === 401 || response.status === 403) {
        outcome.failure = { kind: 'auth-rejected', detail: `update-bot(avatar) status ${response.status}` }
        return outcome
      }
      if (response.status !== 200) {
        outcome.failure = { kind: 'route-unreachable', detail: `update-bot(avatar) status ${response.status}` }
        return outcome
      }
      const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
      if (body.ok !== true) {
        outcome.failure = { kind: 'create-failed', detail: typeof body.error?.message === 'string' ? body.error.message : 'update-bot(avatar) refused' }
        return outcome
      }
      outcome.created.push({ id: 'chief:avatar', botId: 'chief' })
      deps.log?.('bypass.roster.chief-avatar', {})
    }
  }

  // 6) Chief 改名：走 update-bot，只改 name；只在当前名仍是旧名时才发（用户后来改过的不按回去）。
  if (deps.chiefRename !== undefined && chief !== undefined) {
    if (chief.name !== deps.chiefRename.from) {
      outcome.skipped.push('chief: name-present')
    } else {
      const response = await post('update-bot', { id: chief.id, name: deps.chiefRename.to })
      if (response === null) return outcome
      if (response.status === 401 || response.status === 403) {
        outcome.failure = { kind: 'auth-rejected', detail: `update-bot(name) status ${response.status}` }
        return outcome
      }
      if (response.status !== 200) {
        outcome.failure = { kind: 'route-unreachable', detail: `update-bot(name) status ${response.status}` }
        return outcome
      }
      const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
      if (body.ok !== true) {
        outcome.failure = {
          kind: 'create-failed',
          detail: typeof body.error?.message === 'string' ? body.error.message : 'update-bot(name) refused'
        }
        return outcome
      }
      outcome.created.push({ id: 'chief:rename', botId: chief.id })
      deps.log?.('bypass.roster.chief-renamed', { to: deps.chiefRename.to })
    }
  }


  // 7) 清掉我们早期错误写入的 agentPreset：ds-bot 不许 Bot 用 preset，留着设置页就报红字。
  //    只在值仍是我们写的那一个（LEGACY_AGENT_PRESET）时才清；空串表示清除。
  if (chief !== undefined && chief.agentPreset === LEGACY_AGENT_PRESET) {
    const response = await post('update-bot', { id: chief.id, agentPreset: '' })
    if (response === null) return outcome
    if (response.status === 401 || response.status === 403) {
      outcome.failure = { kind: 'auth-rejected', detail: `update-bot(preset) status ${response.status}` }
      return outcome
    }
    if (response.status !== 200) {
      outcome.failure = { kind: 'route-unreachable', detail: `update-bot(preset) status ${response.status}` }
      return outcome
    }
    const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
    if (body.ok !== true) {
      outcome.failure = {
        kind: 'create-failed',
        detail: typeof body.error?.message === 'string' ? body.error.message : 'update-bot(preset) refused'
      }
      return outcome
    }
    outcome.created.push({ id: 'chief:preset-cleared', botId: chief.id })
    deps.log?.('bypass.roster.preset-cleared', {})
  }

  return outcome
}

/** Chief 改名目标（唯一出处）；接线层的 buildRosterRunInput 用它。 */
export const CHIEF_NAME = '小道童一卦'
export const CHIEF_LEGACY_NAME = 'Chief'
