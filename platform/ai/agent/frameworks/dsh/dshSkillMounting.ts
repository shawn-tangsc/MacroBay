/**
 * Owner: platform/desktop/main/dsh。
 *
 * 把角色技能真正挂到 Bot 上（2026-12-12 真机：青鳞说「技能不在，直接按 brief 成文」）。
 *
 * 事实链：`skillDirs[]` 一直有、预置里也写了 `skill-filesystem`——但花名册的 Bot **不用 preset**
 * （ds-bot 的 Bot 要自带 prompt，preset 会把它替换掉），所以那些技能文件从来没进过它的会话。
 * 平台本来就支持「技能 = 共享能力，挂到 Bot 上」（`capability-save` + `bot-capability` 两个路由），
 * 这里就走这两个路由，**内容没变不重写、已挂上不再挂**（幂等）。
 *
 * 为什么不是把 SKILL.md 塞进 instructions：`publish-write` 一份 78 KB，instructions 每条消息都带，
 * 那是把「按需加载」烧成「每轮都读」。技能就是要走技能系统。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CHANNEL_BOT_SKILL_DIRS, type ChannelBotSpec } from './dshDsBotChannelBot'
import { CHANNEL_BOT_PRESET_ID, type RosterMap, type RosterOutcome } from './dshDsBotRoster'
import { readCapabilityLibrary } from './dshDsBotState'

export type SkillMountWork = Readonly<{
  /** 需要写进共享能力库的技能（同名只写一次，多个角色共用一本时也只写一次）。 */
  save: ReadonlyArray<Readonly<{ name: string; content: string; description: string }>>
  /** 需要挂到某只 Bot 上的技能。 */
  attach: ReadonlyArray<Readonly<{ botId: string; name: string }>>
}>

export type SkillPlan = Readonly<{ id: string; name: string; skillDirs: readonly string[] }>

/** 只要 id / name / skillDirs 三样：花名册计划与频道 bot 的轻量计划都满足。 */
export type RosterSkillPlan = Readonly<{ id: string; name: string; skillDirs?: readonly string[] }>

/** 祖师爷的轻量技能计划（它不在花名册 plans 里，走单独的建法）。 */
export function channelBotSkillPlan(channelBot: ChannelBotSpec | undefined): RosterSkillPlan | undefined {
  if (channelBot === undefined) return undefined
  const dirs = channelBot.skillDirs ?? CHANNEL_BOT_SKILL_DIRS
  return dirs.length === 0 ? undefined : { id: CHANNEL_BOT_PRESET_ID, name: channelBot.name, skillDirs: dirs }
}

/** 花名册计划 + 祖师爷（若有技能）：提前返回与挂载都用这一份，别两处各算一遍。 */
export function skillPlansWithChannel(
  plans: readonly RosterSkillPlan[],
  channelBot: ChannelBotSpec | undefined
): readonly RosterSkillPlan[] {
  const channelPlan = channelBotSkillPlan(channelBot)
  return channelPlan === undefined ? plans : [...plans, channelPlan]
}

export type SkillTarget = Readonly<{
  id: string
  name: string
  capabilities: readonly string[]
}>

/** 共享能力库里的一项（只取判断幂等要用的字段）。 */
export type SkillLibraryItem = Readonly<{ kind: string; content?: string }>

export type SkillReadResult = Readonly<{ content: string; description: string }>

/** 去 YAML frontmatter 与首尾空白；description 优先取 frontmatter，其次取第一句引用/标题。 */
export function readSkillFile(path: string): SkillReadResult | undefined {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  const normalized = text.replace(/^\uFEFF/, '')
  let body = normalized.trim()
  let description = ''
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(normalized)
  if (front !== null) {
    body = normalized.slice(front[0].length).trim()
    const match = /^description:\s*(.*)$/m.exec(front[1] ?? '')
    if (match !== null) description = match[1]!.trim().replace(/^['"]|['"]$/g, '')
  }
  if (description === '') {
    // 这份技能没有 frontmatter：取第一句引用（`> …`），没有就取一级标题。
    const quote = /^>\s*(.+)$/m.exec(body)
    const heading = /^#\s+(.+)$/m.exec(body)
    description = (quote?.[1] ?? heading?.[1] ?? '').trim()
  }
  if (body === '') return undefined
  return { content: body, description: description.slice(0, 2000) }
}

/**
 * 算出这次启动要做什么（纯函数，方便用例逐条断言）。
 *
 * - 技能文件读不到 → 进 `missing`，**不写空内容**（写了等于让角色读到一本空技能）；
 * - 库里的内容与文件逐字相同 → 不重写；
 * - Bot 已经挂了这本 → 不再挂。
 */
export function planSkillMounting(input: {
  skills: readonly SkillPlan[]
  bots: readonly SkillTarget[]
  skillsRoot: string
  /** 可选：平台技能根（祖师爷的 liuyao/meihua 在这里，不在产品根）。 */
  platformSkillsRoot?: string
  /** 可选：跨能力共享技能根（`capabilities/shared-skills`）。 */
  sharedSkillsRoot?: string
  /** 可选：能力包技能根（每包一个，按 packId 字典序；架构师 2026-12-18 契约）。 */
  capabilitySkillsRoots?: readonly string[]
  library: Readonly<Record<string, SkillLibraryItem>>
  rosterMap?: Readonly<Record<string, string>>
  readSkill?: (path: string) => SkillReadResult | undefined
}): Readonly<{ work: SkillMountWork; missing: ReadonlyArray<{ name: string; path: string }> }> {
  const read = input.readSkill ?? readSkillFile
  const byId = new Map(input.bots.map((bot) => [bot.id, bot]))
  const byName = new Map(input.bots.map((bot) => [bot.name, bot]))
  const saves = new Map<string, { name: string; content: string; description: string }>()
  const attach: Array<{ botId: string; name: string }> = []
  const missing: Array<{ name: string; path: string }> = []
  for (const skill of input.skills) {
    // 先按映射表认 id，认不到再按显示名认（改名后映射表仍在，名字只是兜底）。
    const mapped = input.rosterMap?.[skill.id]
    const bot = (mapped === undefined ? undefined : byId.get(mapped)) ?? byName.get(skill.name)
    for (const dir of skill.skillDirs) {
      const primaryPath = join(input.skillsRoot, dir, 'SKILL.md')
      // 候选顺序（架构师 2026-12-18）：产品根 → 各能力包根 → 共享根 → 平台根。
      const roots = [...new Set([
        input.skillsRoot,
        ...(input.capabilitySkillsRoots ?? []),
        ...(input.sharedSkillsRoot === undefined ? [] : [input.sharedSkillsRoot]),
        ...(input.platformSkillsRoot === undefined ? [] : [input.platformSkillsRoot])
      ])]
      let file: SkillReadResult | undefined
      for (const root of roots) {
        file = read(join(root, dir, 'SKILL.md'))
        if (file !== undefined) break
      }
      if (file === undefined) {
        if (!missing.some((item) => item.name === dir)) missing.push({ name: dir, path: primaryPath })
        continue
      }
      // 同名技能只写一次（四个写手共用 publish-write）。
      if (!saves.has(dir) && (input.library[dir]?.kind !== 'skill' || input.library[dir]?.content !== file.content)) {
        saves.set(dir, { name: dir, content: file.content, description: file.description })
      }
      if (bot !== undefined && !bot.capabilities.includes(dir)
        && !attach.some((item) => item.botId === bot.id && item.name === dir)) {
        attach.push({ botId: bot.id, name: dir })
      }
    }
  }
  return { work: { save: [...saves.values()], attach }, missing }
}

/** 文件存在性预检：技能根不存在就整段不挂（写一条指向不存在目录的技能比没有更糟）。 */
export function skillsRootUsable(skillsRoot: string | undefined): skillsRoot is string {
  return skillsRoot !== undefined && skillsRoot.trim() !== '' && existsSync(skillsRoot)
}

export type SkillMountFailureKind =
  | 'route-unreachable'
  | 'auth-rejected'
  | 'capability-save-refused'
  | 'capability-attach-refused'

export type SkillMountOutcome = Readonly<{
  saved: readonly string[]
  attached: ReadonlyArray<{ botId: string; name: string }>
  failure?: Readonly<{ kind: SkillMountFailureKind; detail: string }>
}>

/**
 * 清单这一轮要不要做挂载（纯读：技能根、能力库、bot 已挂能力）。
 * 「待建角色也带技能」也算要——新建出来的 bot 还没有能力，挂载那一步会给它挂上。
 */
export function skillMountNeeded(input: {
  plans: readonly RosterSkillPlan[]
  bots: ReadonlyArray<{ id: string; name: string; capabilities?: readonly string[] }>
  pendingPlans?: readonly RosterSkillPlan[]
  skillsRoot?: string
  platformSkillsRoot?: string
  sharedSkillsRoot?: string
  capabilitySkillsRoots?: readonly string[]
  dshHome?: string
  rosterMap?: RosterMap
}): boolean {
  const skillsRoot = [input.skillsRoot, ...(input.capabilitySkillsRoots ?? []), input.sharedSkillsRoot, input.platformSkillsRoot].find(skillsRootUsable)
  if (!skillsRootUsable(skillsRoot) || input.dshHome === undefined) return false
  const plans = input.plans.filter((plan) => (plan.skillDirs?.length ?? 0) > 0)
  if (plans.length === 0) return false
  if ((input.pendingPlans ?? []).some((plan) => (plan.skillDirs?.length ?? 0) > 0)) return true
  const { work } = planSkillMounting({
    skills: plans.map((plan) => ({ id: plan.id, name: plan.name, skillDirs: plan.skillDirs ?? [] })),
    bots: input.bots.map((bot) => ({ id: bot.id, name: bot.name, capabilities: bot.capabilities ?? [] })),
    skillsRoot,
    ...(input.platformSkillsRoot === undefined ? {} : { platformSkillsRoot: input.platformSkillsRoot }),
    ...(input.sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot: input.sharedSkillsRoot }),
    ...(input.capabilitySkillsRoots === undefined || input.capabilitySkillsRoots.length === 0 ? {} : { capabilitySkillsRoots: input.capabilitySkillsRoots }),
    library: readCapabilityLibrary(input.dshHome),
    ...(input.rosterMap === undefined ? {} : { rosterMap: input.rosterMap })
  })
  return work.save.length > 0 || work.attach.length > 0
}

/**
 * 执行挂载；不需要就什么都不发。失败时把 `outcome.failure` 写进去并返回 false
 * （调用方据此停手，与其它 roster 步骤同一套失败口径）。
 */
export async function mountRosterSkills(input: {
  plans: readonly RosterSkillPlan[]
  bots: ReadonlyArray<{ id: string; name: string; capabilities?: readonly string[] }>
  skillsRoot?: string
  platformSkillsRoot?: string
  sharedSkillsRoot?: string
  capabilitySkillsRoots?: readonly string[]
  dshHome?: string
  rosterMap?: RosterMap
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  log?: (event: string, fields?: Record<string, unknown>) => void
  outcome: RosterOutcome
}): Promise<boolean> {
  const skillsRoot = [input.skillsRoot, ...(input.capabilitySkillsRoots ?? []), input.sharedSkillsRoot, input.platformSkillsRoot].find(skillsRootUsable)
  if (!skillsRootUsable(skillsRoot) || input.dshHome === undefined) return true
  const plans = input.plans.filter((plan) => (plan.skillDirs?.length ?? 0) > 0)
  if (plans.length === 0) return true
  const planned = planSkillMounting({
    skills: plans.map((plan) => ({ id: plan.id, name: plan.name, skillDirs: plan.skillDirs ?? [] })),
    bots: input.bots.map((bot) => ({ id: bot.id, name: bot.name, capabilities: bot.capabilities ?? [] })),
    skillsRoot,
    ...(input.platformSkillsRoot === undefined ? {} : { platformSkillsRoot: input.platformSkillsRoot }),
    ...(input.sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot: input.sharedSkillsRoot }),
    ...(input.capabilitySkillsRoots === undefined || input.capabilitySkillsRoots.length === 0 ? {} : { capabilitySkillsRoots: input.capabilitySkillsRoots }),
    library: readCapabilityLibrary(input.dshHome),
    ...(input.rosterMap === undefined ? {} : { rosterMap: input.rosterMap })
  })
  for (const miss of planned.missing) input.log?.('dsh.skills.file-missing', { name: miss.name, path: miss.path })
  if (planned.work.save.length === 0 && planned.work.attach.length === 0) return true
  const mounted = await mountSkills({ work: planned.work, post: input.post, log: input.log })
  if (mounted.failure !== undefined) {
    input.outcome.failure = { kind: mounted.failure.kind, detail: mounted.failure.detail }
    return false
  }
  input.log?.('dsh.skills.mounted', { saved: mounted.saved.length, attached: mounted.attached.length })
  return true
}

/**
 * 祖师爷的技能要等它建出来（或确认已存在）之后才能按 id 挂：
 * save 在常规挂载那一步可能已做，attach 必须在这一步之后。
 */
export async function mountChannelBotSkills(input: {
  channelBot?: ChannelBotSpec
  existing: ReadonlyArray<{ id: string; name: string }>
  liveBots: Array<{ id: string; name: string; capabilities?: readonly string[] }>
  created: ReadonlyArray<{ id: string; botId: string }>
  skillsRoot?: string
  platformSkillsRoot?: string
  sharedSkillsRoot?: string
  capabilitySkillsRoots?: readonly string[]
  dshHome?: string
  rosterMap?: RosterMap
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  log?: (event: string, fields?: Record<string, unknown>) => void
  outcome: RosterOutcome
}): Promise<boolean> {
  const plan = channelBotSkillPlan(input.channelBot)
  if (plan === undefined || input.channelBot === undefined) return true
  const botId = input.created.find((entry) => entry.id === CHANNEL_BOT_PRESET_ID)?.botId
    ?? input.existing.find((bot) => bot.name === input.channelBot!.name)?.id
  if (botId !== undefined && !input.liveBots.some((bot) => bot.id === botId)) {
    input.liveBots.push({ id: botId, name: input.channelBot.name, capabilities: [] })
  }
  return mountRosterSkills({
    plans: [plan],
    bots: input.liveBots,
    skillsRoot: input.skillsRoot,
    ...(input.platformSkillsRoot === undefined ? {} : { platformSkillsRoot: input.platformSkillsRoot }),
    ...(input.sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot: input.sharedSkillsRoot }),
    dshHome: input.dshHome,
    rosterMap: input.rosterMap,
    post: input.post,
    log: input.log,
    outcome: input.outcome
  })
}

/**
 * 执行挂载。任何一步失败都**停手并具名**（不继续在下一条上重试）：
 * 鉴权/路由失败继续打也是白打，而部分成功会留下「一半角色有技能」的迷惑状态。
 */
export async function mountSkills(input: {
  work: SkillMountWork
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  log?: (event: string, fields?: Record<string, unknown>) => void
}): Promise<SkillMountOutcome> {
  const saved: string[] = []
  const attached: Array<{ botId: string; name: string }> = []
  for (const skill of input.work.save) {
    const response = await input.post('capability-save', {
      name: skill.name,
      kind: 'skill',
      description: skill.description,
      content: skill.content
    })
    if (response === null) return { saved, attached, failure: { kind: 'route-unreachable', detail: `capability-save ${skill.name}` } }
    if (response.status === 401 || response.status === 403) {
      return { saved, attached, failure: { kind: 'auth-rejected', detail: `capability-save status ${response.status}` } }
    }
    if (response.status !== 200) {
      return { saved, attached, failure: { kind: 'route-unreachable', detail: `capability-save status ${response.status}` } }
    }
    const body = await response.json().catch(() => null) as { ok?: unknown; error?: { message?: unknown } } | null
    if (body?.ok !== true) {
      const message = typeof body?.error?.message === 'string' ? body.error.message : 'capability-save refused'
      return { saved, attached, failure: { kind: 'capability-save-refused', detail: `${skill.name}: ${message}` } }
    }
    saved.push(skill.name)
    input.log?.('dsh.skills.saved', { name: skill.name, chars: skill.content.length })
  }
  for (const item of input.work.attach) {
    const response = await input.post('bot-capability', { botId: item.botId, name: item.name, attached: true })
    if (response === null) return { saved, attached, failure: { kind: 'route-unreachable', detail: `bot-capability ${item.name}` } }
    if (response.status === 401 || response.status === 403) {
      return { saved, attached, failure: { kind: 'auth-rejected', detail: `bot-capability status ${response.status}` } }
    }
    if (response.status !== 200) {
      return { saved, attached, failure: { kind: 'route-unreachable', detail: `bot-capability status ${response.status}` } }
    }
    const body = await response.json().catch(() => null) as { ok?: unknown; error?: { message?: unknown } } | null
    if (body?.ok !== true) {
      const message = typeof body?.error?.message === 'string' ? body.error.message : 'bot-capability refused'
      return { saved, attached, failure: { kind: 'capability-attach-refused', detail: `${item.name} → ${item.botId}: ${message}` } }
    }
    attached.push({ botId: item.botId, name: item.name })
    input.log?.('dsh.skills.attached', { botId: item.botId, name: item.name })
  }
  return { saved, attached }
}
