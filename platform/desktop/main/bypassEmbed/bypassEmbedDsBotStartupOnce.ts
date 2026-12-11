/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 子进程 ready 之后的那点维护，**只在两种时机写**：
 *
 * 1. **首次安装**（花名册还是空的）→ 自动建一次，否则开箱没有任何角色；
 * 2. **用户手动**调 `applyRosterNow` / `resetRoleSessionsNow`。
 *
 * 普通启动**只读不写**（用户 2026-12-10：「每次一重启就自动重新创建」不要）。
 * 之前那条「每次启动删掉 15 只再按预置重建」的路径已经从这里撤掉——它会让 botId 全换新、
 * 已聊出来的会话被归档；现在只有人点「重置角色会话」才做，并且界面上要写清代价。
 *
 * 三条不变量：
 * - 启动补缺只走 `mode: 'create-only'`：已存在的角色不同步指令、不换头像、不换 id；
 * - 每进程只跑一次（子进程崩溃重启不算新的一次启动）；
 * - 失败不阻塞启动：握手/建/删任何一步失败都只记具名日志。
 */

import { ensureDsBotRoster, type RosterOutcome } from './bypassEmbedDsBotRoster'
import { buildRosterRunInput } from './bypassEmbedDsBotRosterInputs'
import {
  inspectRosterPending,
  isRosterEmpty,
  type RosterPendingItem
} from './bypassEmbedDsBotRosterInspect'
import { computeSnapshot, diffSnapshot, type RosterSnapshot, type SnapshotInput } from './bypassEmbedDsBotSnapshot'
import { readRosterFile, writeRosterFile } from './bypassEmbedDsBotState'
import { retireRemovedRoleBots } from './bypassEmbedDsBotRetiredRoles'
import { createDshBotPost } from './bypassEmbedDsBotPost'
import { coordinationDatabasePath, stopActiveWorksBeforeReset } from './bypassEmbedDsBotStopWorks'
import { createBotPayloadOf } from './bypassEmbedDsBotCreatePayload'

export type DsBotStartupOnceDeps = {
  url: string
  dshHome: string
  root: string
  sharedWriting: string
  fetchImpl: typeof fetch
  sessionExists: (botId: string) => boolean
  skillsRoot?: string
  chiefAvatar?: { dataUrl: string }
  /** 会话目录字节数（报告的「会归档多大」）；拿不到就不传。 */
  sessionBytes?: (botId: string) => number | undefined
  /**
   * 这只 bot 上有没有在飞的 `ask_bot` 调用（用户 2026-12-10：重置与在飞的 ask_bot 互斥）。
   *
   * `ask_bot` 不是 work，`cancel-work` 停不掉它；重置会把那一轮打断、结果丢失。
   * 所以查询有就**拒绝重置**。今天 not 接线时传 undefined —— 那时记一条
   * `ask-bot-in-flight-unknown` 并照旧重置（既有行为），不假装查过了。
   */
  inFlightAskBot?: (botId: string) => boolean
  /** 当前 MCP 工具名清单（用来判「工具表变了」）。不传就当这一项不参与比对。 */
  toolCatalog?: readonly string[]
  /** 角色 id → 挂在这只身上的能力名（不传就按「祖师爷有 ask-bot，其余没有」算）。 */
  capabilitiesOf?: (roleId: string) => string[]
  /** 重置时给旧 bot 改名用的本地时刻（统一格式化 + 读者时区）。不传就不做自动重置。 */
  nowLabel?: () => string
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
  return buildRosterRunInput({
    dshHome: deps.dshHome,
    root: deps.root,
    url: deps.url,
    sharedWriting: deps.sharedWriting,
    fetchImpl: deps.fetchImpl,
    sessionExists: deps.sessionExists,
    ...(deps.skillsRoot === undefined ? {} : { skillsRoot: deps.skillsRoot }),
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
export async function runDsBotStartupOnce(deps: DsBotStartupOnceDeps): Promise<void> {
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
       * 它没事会自己记 `bypass.roster.noop`（在握手之前就返回，不花请求）。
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

    // 再按需重置：能力集合变、或工具清单变了才重置；只改人设不重置（下一轮就用新文本）。
    if (diff.resetRoles.length > 0) {
      const nowLabel = deps.nowLabel
      if (nowLabel === undefined) {
        deps.warn('roster.reset-skipped', { reason: 'no-clock', roles: diff.resetRoles })
      } else {
        // 重置现在是**不可恢复**的（删旧建新）。先记一行「要删哪几只、各多大」，再去删。
        const mapNow = rosterInput.rosterMap ?? {}
        deps.log('roster.reset-plan', {
          count: diff.resetRoles.length,
          roles: diff.resetRoles.map((roleId) => ({
            roleId,
            botId: mapNow[roleId],
            sessionBytes: deps.sessionBytes?.(mapNow[roleId] ?? '')
          }))
        })
        for (const roleId of diff.resetRoles) {
          const before = prev.capabilities[roleId] ?? []
          const after = next.capabilities[roleId] ?? []
          const result = await resetRoleSessionsNow(deps, roleId, nowLabel)
          if (result.failure !== undefined) {
            deps.warn('roster.reset-skipped', { roleId, reason: result.failure.kind })
            continue
          }
          deps.log('roster.reset', {
            roleId,
            botId: result.createdBotId,
            before: diff.toolCatalogChanged && before.length === after.length ? ['tool-catalog'] : before,
            after: diff.toolCatalogChanged && before.length === after.length ? ['tool-catalog'] : after
          })
        }
      }
    }

    writeSnapshotFile(deps.root, next)
  } catch (error) {
    deps.warn('roster-threw', { message: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * 写快照。**bots 一律以此刻磁盘上的为准**：这一轮 ensureDsBotRoster / 重置可能刚换了某个角色的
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

function toFileFields(snapshot: RosterSnapshot): Pick<import('./bypassEmbedDsBotState').RosterFile, 'appliedInstructions' | 'appliedCapabilities' | 'appliedToolCatalog'> {
  return {
    appliedInstructions: snapshot.instructions,
    appliedCapabilities: snapshot.capabilities,
    appliedToolCatalog: snapshot.toolCatalog
  }
}

/** 文件里三份指纹齐了才算「有快照」；缺一份就当首启（不猜半份）。 */
function snapshotOf(file: import('./bypassEmbedDsBotState').RosterFile | null): RosterSnapshot | null {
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
 * **不含**清会话（那是另一个动作，见 `resetRoleSessionsNow`）。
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

export type RoleResetPreview = { roleId: string; name: string; sessionBytes: number | undefined }

/** 一个角色在花名册里的现状（界面每行一条；id 只给内部用，界面显示 name）。 */
export type RosterRoleRow = {
  roleId: string
  name: string
  botId: string
  /** 这个角色的历史会话大小；拿不到就是 undefined（界面写「未知」，不许写 0）。 */
  sessionBytes: number | undefined
}

/** 列出可被单独重置的角色（= 花名册里已经存在的那些）。 */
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

/**
 * 单个角色的重置代价预览（确认框用）。
 *
 * 现在的「重置」**不删任何东西**：把当前这只改名带走历史，再用原名新建一只空的。
 * 所以预览要说的是「这一只的历史有多大」——它会留在改名后的那只上，仍可查看。
 */
export function previewRoleReset(deps: DsBotStartupOnceDeps, roleId: string): RoleResetPreview | undefined {
  const row = listRosterRoles(deps).find((candidate) => candidate.roleId === roleId)
  if (row === undefined) return undefined
  return { roleId: row.roleId, name: row.name, sessionBytes: row.sessionBytes }
}

export type RoleResetOutcome = {
  roleId: string
  /** 旧那只的 botId（它已被删除；留着给日志与对账）。 */
  removedBotId?: string
  createdBotId?: string
  failed?: { stage: 'delete' | 'create' | 'avatar'; detail: string }
  failure?: { kind: string; detail: string }
}

/**
 * 手动「重置这一个角色」= **改名 + 新建**，一只都不删（用户 2026-12-10）。
 *
 * ```
 * ① 当前那只见「<名字> · <本地时刻>」——历史会话全留在它身上，读者以后能翻、能分析；
 * ② 用原名新建一只空的，instructions / 头像 / 模型沿用同一份预置；
 * ③ 花名册映射指向新的那只：旧那只因为改了名，自然不再算「花名册角色」，也不会被当成待同步项。
 * ```
 *
 * 为什么不用 delete-bot：删掉就只剩 archive，读者翻不回去；改名既断开了上下文，又把历史留在原地。
 *
 * `nowLabel` 由调用方给（统一时刻格式化 + 读者时区），这里不自己拼时间串。
 */
export async function resetRoleSessionsNow(
  deps: DsBotStartupOnceDeps,
  roleId: string,
  nowLabel: () => string
): Promise<RoleResetOutcome> {
  const rosterInput = rosterInputOf(deps)
  const plan = rosterInput.plans.find((candidate) => candidate.id === roleId)
  if (plan === undefined) {
    return { roleId, failure: { kind: 'unknown-role', detail: roleId } }
  }
  const bots = rosterInput.existingBots ?? []
  const map: Record<string, string> = { ...(rosterInput.rosterMap ?? {}) }
  const current = bots.find((candidate) => candidate.id === map[roleId])
    ?? bots.find((candidate) => candidate.name === plan.name)
  if (current === undefined) {
    return { roleId, failure: { kind: 'bot-missing', detail: plan.name } }
  }

  // 在飞的 ask_bot 停不掉（它不是 work），有就不许重置：宁可这一个角色晚一次。
  if (deps.inFlightAskBot === undefined) {
    deps.warn('ask-bot-in-flight-unknown', { roleId, note: '没有在飞查询接口，本次按既有行为继续' })
  } else if (deps.inFlightAskBot(current.id)) {
    deps.warn('role-reset-aborted', { roleId, kind: 'ask-bot-in-flight' })
    return { roleId, failure: { kind: 'ask-bot-in-flight', detail: plan.name } }
  }

  const poster = await createDshBotPost({ url: rosterInput.url, fetchImpl: rosterInput.fetchImpl })
  if (!poster.ok) return { roleId, failure: { kind: poster.kind, detail: poster.detail } }

  // ⓪ 先把以这只为目标的、未终态的活停干净：换会话之前带着在办的活，结果就会投进死地址。
  //    停活失败 → 中止这次重置（宁可晚一次，也不留死地址）。
  const stopped = await stopActiveWorksBeforeReset({
    databasePath: coordinationDatabasePath(deps.dshHome),
    botId: current.id,
    roleId,
    log: deps.log,
    cancel: async (workId) => {
      const response = await poster.post('cancel-work', { id: workId })
      return response !== null && response.ok
    }
  })
  if (!stopped.ok) {
    deps.warn('role-reset-aborted', { roleId, step: 'stop-works', workId: stopped.failed.workId, detail: stopped.failed.detail })
    return { roleId, failure: { kind: 'stop-works-failed', detail: stopped.failed.detail } }
  }

  // ① 删除旧 bot（用户 2026-12-10 改口：不留带时刻的副本）。
  //    删失败就中止——**不许**接着同名新建，否则列表里就有两只同名、映射指哪只都不知道。
  const removed = await poster.post('delete-bot', { id: current.id })
  if (removed === null) return { roleId, failure: { kind: 'route-unreachable', detail: 'delete-bot: no response' } }
  if (removed.status === 401 || removed.status === 403) {
    return { roleId, failure: { kind: 'auth-rejected', detail: `delete-bot ${removed.status}` } }
  }
  if (removed.status !== 200) {
    return { roleId, failed: { stage: 'delete', detail: `status ${removed.status}` } }
  }
  deps.log('role-deleted', { roleId, botId: current.id })

  // ② 用原名新建一只空的：payload 与 roster 建角色同源，但**继承这只角色现在的配置**
  //    （模型、人设、图片头像）：重置清的是会话，不是读者做过的设置（用户 2026-12-12）。
  const inherited = createBotPayloadOf(plan, {
    ...(current.model === undefined ? {} : { model: current.model }),
    instructions: current.instructions,
    ...(current.avatarImage === undefined ? {} : { avatarImage: current.avatarImage })
  })
  const created = await poster.post('create-bot', inherited.payload)
  if (created === null) return { roleId, failure: { kind: 'route-unreachable', detail: 'create-bot: no response' } }
  if (created.status === 401 || created.status === 403) {
    return { roleId, failure: { kind: 'auth-rejected', detail: `create-bot ${created.status}` } }
  }
  let body: { ok?: unknown; value?: { id?: unknown }; error?: { message?: unknown } } = {}
  try {
    body = (await created.json()) as typeof body
  } catch {
    body = {}
  }
  const createdBotId = typeof body.value?.id === 'string' ? body.value.id : ''
  if (created.status !== 200 || body.ok !== true || createdBotId === '' || !rosterInput.sessionExists(createdBotId)) {
    const detail = typeof body.error?.message === 'string'
      ? body.error.message
      : createdBotId === '' ? 'create-bot returned no id' : `${createdBotId} has no session directory`
    return { roleId, failed: { stage: 'create', detail } }
  }
  map[roleId] = createdBotId
  rosterInput.onRosterMap?.({ ...map })
  deps.log('role-created', { roleId, botId: createdBotId, name: plan.name })

  // ③ 图片头像：与 roster 的补图口径一致（有图才写，写不上不影响「已经重置」）。
  if (inherited.avatarImage !== undefined) {
    const avatar = await poster.post('update-bot', { id: createdBotId, avatar: { image: inherited.avatarImage } })
    if (avatar === null || avatar.status !== 200) {
      deps.warn('role-avatar-failed', { roleId, botId: createdBotId, status: avatar?.status ?? 'none' })
    }
  }

  deps.log('role-reset', { roleId, from: current.id, to: createdBotId, cancelled: stopped.cancelled.length })
  return { roleId, createdBotId }
}
