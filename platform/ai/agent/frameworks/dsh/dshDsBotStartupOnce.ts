/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 子进程 ready 之后的那点维护，**只在两种时机写**：
 *
 * 1. **首次安装**（花名册还是空的）→ 自动建一次，否则开箱没有任何角色；
 * 2. **用户手动**调 `applyRosterNow`。
 *
 * 普通启动**只读不写**（用户 2026-12-10：「每次一重启就自动重新创建」不要）。
 * 「重置」这个动作**已经整个删掉**（用户 2026-12-13：不允许重置，只允许启动换段）：
 * 这里不再有任何「删旧建新」的路径，能力/工具表变了就地重新挂技能、写新人设，会话一律不动。
 *
 * 三条不变量：
 * - 启动补缺只走 `mode: 'create-only'`：已存在的角色不同步指令、不换头像、不换 id；
 * - 每进程只跑一次（子进程崩溃重启不算新的一次启动）；
 * - 失败不阻塞启动：握手/建/删任何一步失败都只记具名日志。
 */

import { ensureDsBotRoster, type RosterOutcome } from './dshDsBotRoster.ts'
import { buildRosterRunInput } from './dshDsBotRosterInputs.ts'
import { existsSync } from 'node:fs'
import { existingPlatformSkillsRoot } from '../../skills/skillRoots.ts'
import {
  inspectRosterPending,
  isRosterEmpty,
  type RosterPendingItem
} from './dshDsBotRosterInspect.ts'
import { computeSnapshot, diffSnapshot, type RosterSnapshot, type SnapshotInput } from './dshDsBotSnapshot.ts'
import { readRosterFile, writeRosterFile } from './dshDsBotState.ts'
import { retireRemovedRoleBots } from './dshDsBotRetiredRoles.ts'
import { createDshBotPost } from './dshDsBotPost.ts'
import { ensureToolScopeBotPresetsOnReady } from './dshToolScopeReady.ts'
import { startToolScopeUsageRefresh } from './dshToolScopeUsageRefresh.ts'

export type DsBotStartupOnceDeps = {
  url: string
  dshHome: string
  root: string
  sharedWriting: string
  fetchImpl: typeof fetch
  sessionExists: (botId: string) => boolean
  skillsRoot?: string
  /** 能力包技能根（每包一个，按 packId 字典序）；与产品根一起参与技能查找。 */
  capabilitySkillsRoots?: readonly string[]
  sharedSkillsRoot?: string
  /** 测试/演示可显式覆盖；不给就按运行环境解析开发期或打包后的平台技能根。 */
  platformSkillsRoot?: string
  chiefAvatar?: { dataUrl: string }
  /** 会话目录字节数（报告的「会归档多大」）；拿不到就不传。 */
  sessionBytes?: (botId: string) => number | undefined
  /** 当前 MCP 工具名清单（用来判「工具表变了」）。不传就当这一项不参与比对。 */
  toolCatalog?: readonly string[]
  /** 角色 id → 挂在这只身上的能力名（不传就按「祖师爷有 ask-bot，其余没有」算）。 */
  capabilitiesOf?: (roleId: string) => string[]
  /** info 档：角色建没建。 */
  log: (event: string, fields?: Record<string, unknown>) => void
  /** warn 档：失败与停手。 */
  warn: (event: string, fields?: Record<string, unknown>) => void
}

/** 同一次应用启动只跑一次维护（子进程崩溃重启不算新的一次启动）。 */
let doneThisProcess = false

/** 只给用例用：把「本轮已跑」的标记复位。 */
export function resetStartupGateForTest(): void {
  doneThisProcess = false
}

function rosterInputOf(deps: DsBotStartupOnceDeps) {
  // 只在主技能根已配置时才把平台根接进来：没配技能根的调用方保持「不挂技能」的原行为。
  const platformSkillsRoot = deps.platformSkillsRoot ?? (deps.skillsRoot === undefined ? undefined : existingPlatformSkillsRoot({
    appPath: globalThis.process.cwd(),
    resourcesPath: globalThis.process.resourcesPath,
    exists: (path) => existsSync(path)
  }))
  return buildRosterRunInput({
    dshHome: deps.dshHome,
    root: deps.root,
    url: deps.url,
    sharedWriting: deps.sharedWriting,
    fetchImpl: deps.fetchImpl,
    sessionExists: deps.sessionExists,
    ...(deps.skillsRoot === undefined ? {} : { skillsRoot: deps.skillsRoot }),
    ...(deps.capabilitySkillsRoots === undefined ? {} : { capabilitySkillsRoots: deps.capabilitySkillsRoots }),
    ...(deps.sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot: deps.sharedSkillsRoot }),
    ...(platformSkillsRoot === undefined ? {} : { platformSkillsRoot }),
    ...(deps.chiefAvatar === undefined ? {} : { chiefAvatar: deps.chiefAvatar })
  })
}

/** 清单与花名册的差（界面那行「待应用 N 项」与启动判断读同一份）。 */
export function inspectRoster(deps: DsBotStartupOnceDeps): RosterPendingItem[] {
  const input = rosterInputOf(deps)
  return inspectRosterPending({
    plans: input.plans,
    bots: input.existingBots ?? [],
    rosterMap: input.rosterMap ?? {},
    ...(input.channelBot === undefined
      ? {}
      : { channelBot: input.channelBot })
  })
}

/**
 * 启动维护：首次建齐；否则**只补缺**（缺一个补一个，已存在的原样不动）。
 *
 * 一条 delete-bot 都发不出去——这条是用例盯着的（把重置改回启动路径，那条用例必须红）。
 */
async function runDsBotStartupOnceInner(deps: DsBotStartupOnceDeps): Promise<void> {
  if (doneThisProcess) {
    deps.log('startup-skipped', { reason: 'already-done-this-process' })
    return
  }
  doneThisProcess = true
  try {
    const rosterInput = rosterInputOf(deps)
    const snapshotInput = snapshotInputOf(deps, rosterInput)
    const next = computeSnapshot(snapshotInput)
    const file = readRosterFile(deps.root)
    const prev = snapshotOf(file)

    // 先自愈映射：外部删过 bot（或重置后映射没跟上）时，按当前名字把该角色指回真身。
    // 不做这一步，`resolveAskBotTarget` 会直接 bot-not-found——角色明明在，却说找不到。
    const healed = healRosterMap(rosterInput, deps)
    if (healed > 0) deps.log('roster.map-healed', { count: healed })

    // 先补缺：某个角色不存在才建（这条与「自动应用」无关，任何时候都成立）。
    const pendingCreates = inspectRosterPending({
      plans: rosterInput.plans,
      bots: rosterInput.existingBots ?? [],
      rosterMap: rosterInput.rosterMap ?? {}
    }).filter((item) => item.kind === 'create')
    if (pendingCreates.length > 0) {
      const created = await ensureDsBotRoster({ ...rosterInput, mode: 'create-only', log: deps.log })
      if (created.failure !== undefined) {
        deps.warn('roster-failed', { kind: created.failure.kind, detail: created.failure.detail })
      }
      deps.log('roster.created-missing', { created: created.created.length })
    }

    // 首启（老安装 / 快照被写没了）：只写快照，绝不重置——那一刻我们并不知道「变了」。
    if (prev === null) {
      const bootstrapped = await ensureDsBotRoster({ ...rosterInput, log: deps.log })
      if (bootstrapped.failure !== undefined) {
        deps.warn('roster-failed', { kind: bootstrapped.failure.kind, detail: bootstrapped.failure.detail })
      }
      writeSnapshotFile(deps.root, next)
      deps.log('roster.snapshot-bootstrapped', { count: Object.keys(next.instructions).length })
      return
    }

    const diff = diffSnapshot(prev, next)
    if (diff.isClean) {
      /**
       * 快照只覆盖**人设 / 能力 / 工具清单**；分组（section）、头像、instructions 过期这些
       * 不在快照里，只有 roster 自己的待办清单判得出来。2026-12-11 真机：这里直接 return，
       * 四个写手的 align-sections 永远等不到执行——日志只有一行 `roster.unchanged{pending:0}`。
       * 所以「快照没变」只表示**不用重置**，不表示**没有别的事要做**：仍然跑一遍 roster，
       * 它没事会自己记 `dsh.roster.noop`（在握手之前就返回，不花请求）。
       */
      // 上面「先补缺」这一步已经处理过缺失的角色（它们建的时候自带 section），
      // 这一轮不再跑 ensure——否则同一个缺角色会被建两次（2026-12-11 实测）。下一轮再对齐。
      if (pendingCreates.length === 0) {
        const unchanged = await ensureDsBotRoster({ ...rosterInput, log: deps.log })
        if (unchanged.failure !== undefined) {
          deps.warn('roster-failed', { kind: unchanged.failure.kind, detail: unchanged.failure.detail })
        }
        deps.log('roster.unchanged', { pending: 0, acted: unchanged.created.length })
      } else {
        deps.log('roster.unchanged', { pending: 0, acted: 0, note: 'created-missing-first' })
      }
      return
    }

    // 有变化：先应用（人设/头像/能力都走同一条 roster 路径，不另写一套 diff）。
    const applied = await ensureDsBotRoster({ ...rosterInput, log: deps.log })
    if (applied.failure !== undefined) {
      deps.warn('roster-failed', { kind: applied.failure.kind, detail: applied.failure.detail })
    }
    const changedIds = [...new Set([...diff.instructionsChanged, ...diff.capabilitiesChanged, ...(diff.toolCatalogChanged ? Object.keys(next.instructions) : [])])]
    deps.log('roster.auto-applied', { count: changedIds.length, ids: changedIds })

    // 不重置（用户 2026-12-13：重置整个删掉）：能力/工具表变了就地生效——技能在上面已重挂、
    // 人设下一轮就是新文本；会话一律不动，清上下文只有一条路：应用启动时换段。
    writeSnapshotFile(deps.root, next)
  } catch (error) {
    deps.warn('roster-threw', { message: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * 启动维护的统一入口：先跑花名册维护，再（无论里面是否提前 return）把角色 bot 的 preset
 * 对准已写好的 scope preset。失败只记日志，不抛给 onReady 的调用方。
 */
export async function runDsBotStartupOnce(deps: DsBotStartupOnceDeps): Promise<void> {
  try {
    await runDsBotStartupOnceInner(deps)
    await ensureToolScopeBotPresetsOnReady({
      url: deps.url,
      dshHome: deps.dshHome,
      root: deps.root,
      fetchImpl: deps.fetchImpl,
      env: globalThis.process.env,
      log: (event, fields) => deps.log(event, fields)
    })
    // 用量扫描放后台 worker（不阻塞 ready）；下次启动用新缓存。
    void startToolScopeUsageRefresh({ dshHome: deps.dshHome, root: deps.root }).then((result) => {
      if (result.skipped === true) return
      if (result.ok) {
        deps.log('tool-scope.usage-refreshed', { files: result.files, mapped: result.mapped, roles: result.roles })
      } else {
        deps.warn('tool-scope.usage-refresh-failed', { reason: result.reason })
      }
    })
  } catch (error) {
    deps.warn('tool-scope.presets-failed', { message: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * 写快照。**bots 一律以此刻磁盘上的为准**：这一轮 ensureDsBotRoster 可能刚补建了某个角色
 * bot id 并由 `onRosterMap` 落过盘；这里若写回启动时读到的 `rosterMap`，新 id 就被抹成旧的，
 * 下一轮又按名字回查一遍——那正是「地址还指旧 id」这一类病的源头（2026-12-10 用例 d）。
 */
function writeSnapshotFile(root: string, next: RosterSnapshot): void {
  const latest = readRosterFile(root)
  writeRosterFile(root, { bots: latest?.bots ?? {}, ...(latest ?? {}), version: 1, ...toFileFields(next) })
}

/**
 * 映射自愈：**映射里的 id 已经不在了**，但同名的那只还在 → 把映射指回它。
 *
 * 现实里这是常态：重置换了 id 而映射没跟上、或者有人在外部直接删/建过 bot。
 * 不自愈的话，角色明明在，`resolveAskBotTarget` 只按映射解析 → 一律 bot-not-found。
 *
 * 只改映射，不建、不删、不改任何人设；返回改动条数。
 */
function healRosterMap(rosterInput: ReturnType<typeof rosterInputOf>, deps: DsBotStartupOnceDeps): number {
  const bots = rosterInput.existingBots ?? []
  const map: Record<string, string> = { ...(rosterInput.rosterMap ?? {}) }
  const alive = new Set(bots.map((bot) => bot.id))
  let healed = 0
  for (const plan of rosterInput.plans) {
    const mapped = map[plan.id]
    if (mapped !== undefined && alive.has(mapped)) continue
    const byName = bots.find((bot) => bot.name === plan.name)
    if (byName === undefined) continue
    map[plan.id] = byName.id
    healed += 1
    deps.log('roster.map-healed-one', { roleId: plan.id, from: mapped, to: byName.id })
  }
  if (healed > 0) rosterInput.onRosterMap?.({ ...map })
  return healed
}

/** 快照入参：人设取 plans（含祖师爷与 Chief 的那两份正文由 roster 自己管），能力按角色算。 */
function snapshotInputOf(deps: DsBotStartupOnceDeps, rosterInput: ReturnType<typeof rosterInputOf>): SnapshotInput {
  const roleInstructions: Record<string, string> = {}
  for (const plan of rosterInput.plans) roleInstructions[plan.id] = plan.instructions
  if (rosterInput.channelBot !== undefined) roleInstructions[CHANNEL_BOT_ROLE_ID] = rosterInput.channelBot.instructions
  if (rosterInput.chiefInstructions !== undefined) roleInstructions[CHIEF_ROLE_ID] = rosterInput.chiefInstructions

  const roleCapabilities: Record<string, string[]> = {}
  for (const roleId of Object.keys(roleInstructions)) {
    roleCapabilities[roleId] = deps.capabilitiesOf?.(roleId)
      // 缺省：只有祖师爷挂了 ask-bot（那是 2026-12-10 定的唯一一条能力项）。
      ?? (roleId === CHANNEL_BOT_ROLE_ID ? ['ask-bot'] : [])
  }
  return {
    roleInstructions,
    roleCapabilities,
    toolCatalog: deps.toolCatalog ?? []
  }
}

const CHIEF_ROLE_ID = 'chief'
const CHANNEL_BOT_ROLE_ID = 'channel-bot'

function toFileFields(snapshot: RosterSnapshot): Pick<import('./dshDsBotState.ts').RosterFile, 'appliedInstructions' | 'appliedCapabilities' | 'appliedToolCatalog'> {
  return {
    appliedInstructions: snapshot.instructions,
    appliedCapabilities: snapshot.capabilities,
    appliedToolCatalog: snapshot.toolCatalog
  }
}

/** 文件里三份指纹齐了才算「有快照」；缺一份就当首启（不猜半份）。 */
function snapshotOf(file: import('./dshDsBotState.ts').RosterFile | null): RosterSnapshot | null {
  if (file === null) return null
  const { appliedInstructions, appliedCapabilities, appliedToolCatalog } = file
  if (appliedInstructions === undefined || appliedCapabilities === undefined || appliedToolCatalog === undefined) return null
  return { instructions: appliedInstructions, capabilities: appliedCapabilities, toolCatalog: appliedToolCatalog }
}

export type ApplyRosterOutcome = {
  retired: number
  created: number
  pending: RosterPendingItem[]
  failure?: { kind: string; detail: string }
}

/**
 * 手动「应用角色清单」：退役多余的 → 建缺失 → 同步指令与头像/sync Chief 与祖师爷。
 * **不含**清会话（重置已整个删除：清上下文唯一的路是应用启动换段）。
 */
export async function applyRosterNow(deps: DsBotStartupOnceDeps): Promise<ApplyRosterOutcome> {
  const rosterInput = rosterInputOf(deps)
  const pending = inspectRosterPending({
    plans: rosterInput.plans,
    bots: rosterInput.existingBots ?? [],
    rosterMap: rosterInput.rosterMap ?? {}
  })
  const poster = await createDshBotPost({ url: rosterInput.url, fetchImpl: rosterInput.fetchImpl })
  if (!poster.ok) {
    return { retired: 0, created: 0, pending, failure: { kind: poster.kind, detail: poster.detail } }
  }
  let map: Readonly<Record<string, string>> = rosterInput.rosterMap ?? {}
  const writeMap = (next: Readonly<Record<string, string>>): void => {
    map = next
    rosterInput.onRosterMap?.(next)
  }
  const retired = await retireRemovedRoleBots({
    bots: rosterInput.existingBots ?? [],
    rosterMap: map,
    post: poster.post,
    onRosterMap: writeMap,
    ...(deps.sessionBytes === undefined ? {} : { sessionBytes: deps.sessionBytes }),
    log: deps.log
  })
  if (retired.failure !== undefined) {
    return { retired: retired.removed.length, created: 0, pending, failure: retired.failure }
  }
  const outcome: RosterOutcome = await ensureDsBotRoster({ ...rosterInput, log: deps.log })
  return {
    retired: retired.removed.length,
    created: outcome.created.length,
    pending: inspectRosterPending({
      plans: rosterInput.plans,
      bots: rosterInput.existingBots ?? [],
      rosterMap: map
    }),
    ...(outcome.failure === undefined ? {} : { failure: outcome.failure })
  }
}

/** 一个角色在花名册里的现状（界面每行一条；id 只给内部用，界面显示 name）。 */
export type RosterRoleRow = {
  roleId: string
  name: string
  botId: string
  /** 这个角色的历史会话大小；拿不到就是 undefined（界面写「未知」，不许写 0）。 */
  sessionBytes: number | undefined
}

/** 列出花名册里已经存在的角色（这一屏只显示，不提供任何清会话的动作）。 */
export function listRosterRoles(deps: DsBotStartupOnceDeps): RosterRoleRow[] {
  const rosterInput = rosterInputOf(deps)
  const bots = rosterInput.existingBots ?? []
  const map = rosterInput.rosterMap ?? {}
  const rows: RosterRoleRow[] = []
  for (const plan of rosterInput.plans) {
    const bot = bots.find((candidate) => candidate.id === map[plan.id])
      ?? bots.find((candidate) => candidate.name === plan.name)
    if (bot === undefined) continue
    rows.push({ roleId: plan.id, name: bot.name, botId: bot.id, sessionBytes: deps.sessionBytes?.(bot.id) })
  }
  return rows
}
