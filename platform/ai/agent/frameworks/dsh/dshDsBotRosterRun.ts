/**
 * Owner: platform/desktop/main/dsh。
 *
 * 执行层：握手 → create-bot → 头像 → Chief 四件 → 分组对齐 / 旧名改名 / 空组清理。
 * 判据在各 Roster/Section* 模块；这里只发请求并分类失败。到 400 行就该再拆。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { DSH_DS_BOT_MODEL } from './dshDsBot'

import {
  AVATAR_DATA_URL_LIMIT,
  decideAvatarUpgrade
} from './dshDsBotAvatars'
import { readRosterAvatarImage } from './dshDsBotAvatars'
import { setupChannelBot } from './dshDsBotChannelBotSetup'
import { CHANNEL_BOT_PERMISSION } from './dshDsBotChannelBotPermission'
import { CHANNEL_BOT_NAME, CHANNEL_BOT_PRESET_ID, CHANNEL_BOT_WORK_DIR_SEGMENT, LEGACY_AGENT_PRESET } from './dshDsBotRoster'
import type { RosterDeps, RosterMap, RosterOutcome } from './dshDsBotRoster'
import { mountChannelBotSkills, mountRosterSkills, skillMountNeeded, skillPlansWithChannel } from './dshSkillMounting'
import { alignmentTargets } from './dshDsBotSectionAlign'
import { deputyRenameTargets } from './dshDsBotDeputyRename'
import { applyColorAlignment, applyDeputyRenames, applyEmptySectionRemoval, applySectionAlignment, colorTargetsOf, firstCookie } from './dshDsBotRosterSteps'
import { BUILTIN_GROUP_NAMES } from './dshBuiltInBots'

function recordAvatarConclusion(
  outcome: RosterOutcome,
  log: ((event: string, fields?: Record<string, unknown>) => void) | undefined,
  id: string,
  decision: { action: 'update' | 'skip' | 'none'; reason?: string }
): void {
  outcome.avatarConclusions = [...(outcome.avatarConclusions ?? []), { id, action: decision.action, reason: decision.reason }]
  log?.(`dsh.roster.avatar-${decision.action}`, { id, ...(decision.reason === undefined ? {} : { reason: decision.reason }) })
}

/**
 * 按清单建角色。**任何一步失败就停手**并把这一类原因交回去。
 */
export async function runRosterOnce(deps: RosterDeps): Promise<RosterOutcome> {
  const outcome: RosterOutcome = { created: [], skipped: [] }
  // **按 bot id 认人，不按显示名**：用户改了名也不该再建一个。
  deps.log?.('dsh.roster.inputs', {
    existingNames: [...deps.existingNames],
    existingBots: (deps.existingBots ?? []).map((bot) => `${bot.name}:${bot.id}`),
    mapKeys: Object.keys(deps.rosterMap ?? {})
  })
  const map: RosterMap = { ...(deps.rosterMap ?? {}) }
  const existing = deps.existingBots ?? []
  // 同一轮新建的 bot 也要能被「补头像」看到——2026-12-05 真机用了开跑时的旧名单，九个新角色查不到、无日志。
  const liveBots: Array<{ id: string; name: string; instructions?: string; avatarImage?: string; avatarShape?: string; agentPreset?: string; section?: string; capabilities?: readonly string[] }> = [...existing.map((bot) => ({ ...bot, capabilities: bot.capabilities ?? [] }))]
  const mapBefore = Object.keys(map).length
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
  // **档案自愈**：按名字认出来的 bot 也要写进 map（真机 2026-12-05：roster 里缺兔/蛇/猴三条，
  // 但 bot 实体早在 state.json 里——那三条是 map 逻辑之前建的，按名字跳过就再也不会补）。
  if (Object.keys(map).length !== mapBefore) {
    deps.onRosterMap?.({ ...map })
    deps.log?.('dsh.roster.map-healed', { added: Object.keys(map).length - mapBefore })
  }
  // 旧名认领改名（判据在 `dshDsBotDeputyRename`；这里只应用结果）。
  const renames = deputyRenameTargets({ pending: [...pending], existing })
  for (const rename of renames) {
    pending.splice(pending.indexOf(rename.plan), 1)
    map[rename.plan.id] = rename.botId
    deps.onRosterMap?.({ ...map })
    liveBots.push({ id: rename.botId, name: rename.plan.name })
    for (const duplicate of rename.duplicates) {
      deps.log?.('dsh.roster.rename-ambiguous', {
        id: rename.plan.id, kept: rename.botId, ignored: duplicate.id, ignoredName: duplicate.name
      })
    }
  }

  if (deps.existingBots === undefined) {
    // 接线漏传时 Chief 会被整段跳过（改名/人设/头像/清预设都不生效）。2026-12-05 真机就是这样，
    // 三条角色都建出来了、Chief 四件事一件没做——静默跳过是最难查的一种。
    deps.log?.('dsh.roster.missing-existing-bots', { note: 'chief 的四件事都会被跳过' })
  }
  /**
   * **已有 Bot 的 instructions 过期就同步**（用户 2026-12-05：能力会随版本升级，老安装要对齐）。
   *
   * 之前只在创建时写一次：改了人设/加了取数工具，已建出来的 bot 永远停在旧文本（真机：十二个生肖
   * 都建好了，但它们的 instructions 里没有工具说明，于是「有工具也不用」）。这里只对齐 instructions
   * ——名字、头像、模型、会话一律不动（那些是读者自己的东西）。
   */
  const staleInstructions: Array<{ id: string; botId: string; instructions: string }> = []
  for (const plan of deps.plans) {
    if (pending.includes(plan)) continue
    const botId = map[plan.id] ?? existing.find((bot) => bot.name === plan.name)?.id
    if (botId === undefined) continue
    const bot = existing.find((candidate) => candidate.id === botId)
    if (bot === undefined) continue
    if ((bot.instructions ?? '').trim() === plan.instructions.trim()) continue
    staleInstructions.push({ id: plan.id, botId, instructions: plan.instructions })
  }

  // 侧栏颜色对齐（用户 2026-12-11）：老 bot 也要按新配色改色。
  const staleColors = colorTargetsOf({ plans: deps.plans, pending, map, existing })

  // 分组对齐 + 空组清理的目标（判据在 `dshDsBotSectionAlign`；这里只发请求）。
  const { stale: staleSections, empty: emptySections } = alignmentTargets({
    plans: deps.plans, pending, map, existing,
    sections: deps.sections ?? [], builtinNames: BUILTIN_GROUP_NAMES
  })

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
  // **要不要跑，由「待办动作清单」派生，不手写一串 && 。**
  // 2026-12-05：手写判据漏了 2.6 的祖师爷，导致「其它都齐了」时提前返回、新角色永远建不出来。
  // 以后新增一个动作，只往这个清单里加一条即可；漏加就会在用例里红（有「只缺某一样」的用例）。
  const channelBot = deps.channelBot
  const channelBotMissing = channelBot !== undefined && !existing.some((bot) => bot.name === channelBot.name)
  // 已存在但权限不是「仅可查看」：也算待办（用户 2026-12-06：注册时就该是仅可查看）。
  // 祖师爷的 instructions 与最新规则不同 → 也算待办（2026-12-09：否则已存在的它永远刷不到）。
  const channelBotInstructionsStale = channelBot !== undefined && existing.some(
    (bot) => bot.name === channelBot.name && (bot as { instructions?: string }).instructions !== channelBot.instructions
  )
  const channelBotPermissionWrong = channelBot !== undefined && existing.some(
    (bot) => bot.name === channelBot.name && (bot as { permission?: string }).permission !== CHANNEL_BOT_PERMISSION
  )
  const pendingActions = [
    pending.length > 0 ? 'create-roles' : null,
    staleInstructions.length > 0 ? 'refresh-instructions' : null,
    staleSections.length > 0 ? 'align-sections' : null,
    emptySections.length > 0 ? 'cleanup-empty-sections' : null,
    renames.length > 0 ? 'rename-deputies' : null,
    hasAvatarUpgrade ? 'avatar-upgrade' : null,
    chiefNeedsInstructions ? 'chief-instructions' : null,
    chiefNeedsAvatar ? 'chief-avatar' : null,
    chiefNeedsRename ? 'chief-rename' : null,
    chiefNeedsPresetClean ? 'chief-preset-clean' : null,
    channelBotMissing ? 'channel-bot' : null,
    channelBotPermissionWrong ? 'channel-bot-permission' : null,
    channelBotInstructionsStale ? 'channel-bot-instructions' : null
  ].filter((action): action is string => action !== null)

  if (pendingActions.length === 0 && !skillMountNeeded({ plans: skillPlansWithChannel(deps.plans, channelBot), bots: liveBots, pendingPlans: pending, skillsRoot: deps.skillsRoot, platformSkillsRoot: deps.platformSkillsRoot, sharedSkillsRoot: deps.sharedSkillsRoot, capabilitySkillsRoots: deps.capabilitySkillsRoots, dshHome: deps.dshHome, rosterMap: map })) {
    deps.log?.('dsh.roster.noop', { reason: 'no-pending-actions' })
    // 权限档已是对的也要留一条「跳过」——否则「注册即仅可查看」在日志里看不出是否生效。
    if (channelBot !== undefined) {
      const known = existing.find((bot) => bot.name === channelBot.name) as { id: string; permission?: string } | undefined
      if (known !== undefined && known.permission === CHANNEL_BOT_PERMISSION) {
        deps.log?.('dsh.roster.channel-bot-permission-skipping', { botId: known.id })
      }
    }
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
      /**
       * 431 = **请求头过大**（会话罐里按域名累积了历次启动的票，真机 71 张、约 16 KB）。
       * 与「凭据不对」分开记：前者要清票，后者要改密钥，读者的动作完全不同。
       */
      outcome.failure = {
        kind: 'auth-rejected',
        detail: handshake.status === 431
          ? 'handshake status 431 (headers too large: stale loopback session cookies)'
          : `handshake status ${handshake.status}`
      }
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

  // 1.4) 旧名 → 新名：只改 name（判据与请求在 `dshDsBotRosterSteps`）。
  if (!(await applyDeputyRenames({ post, renames, outcome, log: deps.log }))) return outcome

  // 1.5) 先对齐已有 Bot 的 instructions（只改这一段文本，别的一律不动）
  for (const stale of staleInstructions) {
    const response = await post('update-bot', { id: stale.botId, instructions: stale.instructions })
    if (response === null) return outcome
    if (response.status === 401 || response.status === 403) {
      outcome.failure = { kind: 'auth-rejected', detail: `update-bot status ${response.status}` }
      return outcome
    }
    if (response.status !== 200) {
      outcome.failure = { kind: 'route-unreachable', detail: `update-bot status ${response.status}` }
      return outcome
    }
    outcome.created.push({ id: `${stale.id}:instructions`, botId: stale.botId })
    deps.log?.('dsh.roster.instructions-updated', { id: stale.id })
  }

  // 1.55) 对齐侧栏颜色（只改 color；老 bot 也生效）。
  if (!(await applyColorAlignment({ post, targets: staleColors, outcome, log: deps.log }))) return outcome

  // 1.6) 对齐侧栏分组：只改 section（2026-12-11）。
  if (!(await applySectionAlignment({ post, targets: staleSections, outcome, log: deps.log }))) return outcome

  // 1.7) 空且非内置的分组：删掉（只删确定无人引用的；内置 12 组白名单外不碰）。
  if (!(await applyEmptySectionRemoval({ post, targets: emptySections, outcome, log: deps.log }))) return outcome

  // 2) 一条一条建
  for (const plan of pending) {
    const response = await post('create-bot', {
      name: plan.name,
      role: plan.role,
      color: plan.color,
      avatar: plan.avatarImage === undefined ? { shape: plan.shape } : { image: plan.avatarImage },
      model: plan.model,
      instructions: plan.instructions,
      ...(plan.section === undefined ? {} : { section: plan.section })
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
    // 单条失败（如「already exists」）不许拖停后面的动作：2026-12-05 这里 return，Chief 永远轮不到；只有鉴权/路由失败才整体停手。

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
      deps.log?.('dsh.roster.partial-failure', { id: plan.id, detail: message })
      // 「已存在」= 它其实在，只是我们开跑时那份名单里没有：重读一次再判头像，
      // 别把它当成不存在（否则就是 2026-12-05 那九个生肖静默不补的原因之一）。
      if (deps.rereadBots !== undefined) {
        for (const bot of deps.rereadBots()) {
          if (liveBots.some((known) => known.id === bot.id)) continue
          liveBots.push(bot)
        }
      }
      continue
    }
    const botId = typeof body.value?.id === 'string' ? body.value.id : ''
    // 建完必须真的有会话目录：没有就是「看得见点不开」的那种假货，不算成功。
    if (botId === '' || !deps.sessionExists(botId)) {
      const detail = `bot ${botId === '' ? '(no id)' : botId} has no session directory`
      outcome.partialFailures = [...(outcome.partialFailures ?? []), { id: plan.id, kind: 'session-missing', detail }]
      deps.log?.('dsh.roster.partial-failure', { id: plan.id, kind: 'session-missing' })
      continue
    }
    outcome.created.push({ id: plan.id, botId })
    liveBots.push({ id: botId, name: plan.name, avatarShape: plan.shape, ...(plan.avatarImage === undefined ? {} : { avatarImage: plan.avatarImage }) })
    map[plan.id] = botId
    deps.onRosterMap?.({ ...map })
    deps.log?.('dsh.roster.created', { id: plan.id, botId })
  }

  // 技能挂载放建角色之后（新建的才拿得到 id）；只补缺、失败即停手。
  if (!(await mountRosterSkills({ plans: skillPlansWithChannel(deps.plans, channelBot), bots: liveBots, skillsRoot: deps.skillsRoot, platformSkillsRoot: deps.platformSkillsRoot, sharedSkillsRoot: deps.sharedSkillsRoot, capabilitySkillsRoots: deps.capabilitySkillsRoots, dshHome: deps.dshHome, rosterMap: map, post, log: deps.log, outcome }))) return outcome

  if (deps.mode === 'create-only') {
    // 启动路径到此为止：只补了缺的角色，别的一律不动（用户 2026-12-10）。
    outcome.skipped.push('create-only: 已存在的角色不读不写')
    deps.log?.('dsh.roster.created-missing', { created: outcome.created.length })
    return outcome
  }

  // 2.5) 已有 bot 补「图片头像」：**只在我们创建、且当前仍是我们写的那个图形时**替换。
  //      判据（防覆盖用户）：当前没有 image、且 shape 等于 plan.shape（我们建它时写的就是它）。
  //      用户在它设置里换过形状/换过图 → 一律不动，记 skipped。
  for (const plan of deps.plans) {
    const decision = decideAvatarUpgrade({ plan, bots: liveBots, rosterMap: map })
    // **一个计划一条结论**：none 也必须记（含原因），否则「9 个没写也没有跳过记录」这种洞会再开一次。
    if (decision.action !== 'update') {
      recordAvatarConclusion(outcome, deps.log, plan.id, { action: decision.action, reason: (decision as { reason?: string }).reason })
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
    recordAvatarConclusion(outcome, deps.log, plan.id, { action: 'update' })
    deps.log?.('dsh.roster.avatar-image', { id: plan.id })
  }

  // 2.6/2.7/2.75) 祖师爷：建（缺失时）→ 权限档 → instructions 刷新（细节见 ChannelBotSetup）。
  const channelBotSetup = await setupChannelBot({
    channelBot,
    missing: channelBotMissing,
    existing: existing as readonly { id: string; name: string; instructions?: string; permission?: string; hidden?: boolean }[],
    createdBotId: outcome.created.find((entry) => entry.id === 'channel-bot')?.botId,
    post,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    addCreated: (entry) => outcome.created.push(entry),
    addPartial: (entry) => { outcome.partialFailures = [...(outcome.partialFailures ?? []), entry] }
  })
  if (channelBotSetup.authRejected !== undefined) {
    outcome.failure = { kind: 'auth-rejected', detail: channelBotSetup.authRejected }
    return outcome
  }

  if (outcome.created.some((entry) => entry.id === CHANNEL_BOT_PRESET_ID) && !(await mountChannelBotSkills({ channelBot, existing, liveBots, created: outcome.created, skillsRoot: deps.skillsRoot, platformSkillsRoot: deps.platformSkillsRoot, sharedSkillsRoot: deps.sharedSkillsRoot, capabilitySkillsRoots: deps.capabilitySkillsRoots, dshHome: deps.dshHome, rosterMap: map, post, log: deps.log, outcome }))) return outcome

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
    deps.log?.('dsh.roster.chief-instructions', {})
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
      deps.log?.('dsh.roster.chief-avatar', {})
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
      deps.log?.('dsh.roster.chief-renamed', { to: deps.chiefRename.to })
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
    deps.log?.('dsh.roster.preset-cleared', {})
  }

  return outcome
}
