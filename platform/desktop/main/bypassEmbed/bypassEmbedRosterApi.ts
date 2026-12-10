import { existsSync, readFileSync } from 'node:fs'

import { getPlatformLog } from '../composition/platformCore'
import { getPlatformFetch } from '../../../network/platformFetch'
import { formatShellInstant, resolveSystemTimeZone } from '../../../ui/time/shellTimeFormat'
import {
  applyRosterNow,
  inspectRoster,
  listRosterRoles,
  previewRoleReset,
  resetRoleSessionsNow,
  type DsBotStartupOnceDeps
} from './bypassEmbedDsBotStartupOnce'
import type { BypassPendingItem, BypassRosterIpcApi, BypassRosterRebuildResult } from './bypassEmbedRosterIpc'
import type { RosterPendingItem } from './bypassEmbedDsBotRosterInspect'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'
import { CHANNEL_BOT_NAME, CHIEF_NAME } from './bypassEmbedDsBotRoster'
import { readRosterMap, rosterMapPath, sessionDirBytes, sessionDirExists } from './bypassEmbedDsBotRoster'
import { buildRosterPlans } from './bypassEmbedDsBotRoster'
import { rebuildRosterConfig } from './bypassEmbedDsBotRosterRebuild'

/**
 * 花名册角色（设置 › AI 角色）的读/写实现：**只在这里拼 deps**，composition 只交输入。
 *
 * 为什么单独成文件：`composition/bypassEmbed.ts` 已在 500 行门槛上，把这一整块塞进去就过不去；
 * 按职责拆出来，它也确实是另一件事——「角色清单怎么被管理」，与「旁路怎么装配」无关。
 *
 * 界面只拿 roleId 与显示名，botId 不出这一层。
 */
export type BypassRosterApiInput = {
  dshHome: string
  root: string
  /** 共用写法块；缺它时预置拼不出来，写操作必须给具名失败而不是照做。 */
  sharedWriting: string | undefined
  chiefAvatar: () => { dataUrl: string } | undefined
  /** 读者设置时区；与界面同一口径。 */
  getTimeZone: () => string
  /** 要写时按需拉起子进程，拿地址；拿不到就 null（界面给具名失败）。 */
  ensureUrl: () => Promise<string | null>
}

/**
 * 「配置读不出来」→ 恢复之后、第一次启动对账完成之前的窗口（2026-12-11 架构师/Chief 定）。
 * 界面在这期间禁用「重置」，对账完成由启动链调 `markRosterReconciled()` 置 false——
 * **不许靠读者刷新或再点「应用」来解除**。
 */
let reconciling = false

export function markRosterReconciled(): void {
  reconciling = false
}

/** 只给用例与诊断：当前是否处于「刚恢复、还没对账」的窗口。 */
export function isRosterReconciling(): boolean {
  return reconciling
}

export function createBypassRosterIpcApi(input: BypassRosterApiInput): BypassRosterIpcApi {
  const depsFor = (url: string): DsBotStartupOnceDeps => ({
    url,
    dshHome: input.dshHome,
    root: input.root,
    sharedWriting: input.sharedWriting ?? '',
    // 惰性取：读路径（list 那屏）根本不用网络，别让取 fetch 的失败把整屏打成「配置读不出来」。
    fetchImpl: (request, init) => getPlatformFetch()(request, init),
    sessionExists: (botId) => sessionDirExists(input.dshHome, botId),
    sessionBytes: (botId) => sessionDirBytes(input.dshHome, botId),
    ...(input.chiefAvatar() === undefined ? {} : { chiefAvatar: input.chiefAvatar() }),
    log: (event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}),
    warn: (event, fields) => getPlatformLog().log('warn', `bypass-embed.${event}`, fields ?? {})
  })

  /**
   * 平台角色（祖师爷 / 小道童）也列进这一屏（2026-12-10 用户：他们一直以为这两只“不存在”）。
   * 只列**现在已经存在**的；名字取 bot 记录里的当前名，id 用平台固定的 roleId。
   * 会话大小与生肖同一口径（`undefined` = 拿不到，界面写未知）。
   */
  const platformRows = (): Array<{ roleId: string; name: string; sessionBytes: number | undefined; group: 'platform' }> => {
    let bots: ReturnType<typeof readBotsForRoster>
    try {
      bots = readBotsForRoster(input.dshHome)
    } catch {
      return []
    }
    const pick = (roleId: string, name: string) => {
      const bot = bots.find((candidate) => candidate.name === name)
      if (bot === undefined) return null
      return { roleId, name: bot.name, sessionBytes: sessionDirBytes(input.dshHome, bot.id), group: 'platform' as const }
    }
    return [pick('channel-bot', CHANNEL_BOT_NAME), pick('chief', CHIEF_NAME)].filter((row) => row !== null)
  }

  /** 改名标签：读者时区、精确到分钟、带 GMT±n（与界面同一份格式化）。 */
  const label = (): string =>
    formatShellInstant(new Date().toISOString(), {
      timeZone: input.getTimeZone() || resolveSystemTimeZone(),
      precision: 'minute'
    })

  return {
    list: () => {
      // 平台角色单独算：它只读 bot 记录，读不到也不该拖垮整屏（生肖那半失败时它们照样要列出来）。
      const platform = platformRows()
      // 文件在但读不出来 = 整份配置不可用（架构师 2026-12-11）：这不是「没有映射」，
      // 也不能退化成「空名单」——那会让后面的删除类动作在没有可信名单的情况下照做。
      const strict = strictRosterFileRead(input.root)
      if (strict === 'missing') {
        // 「文件不存在」要分两种（Chief 2026-12-11）：有 bot 才是「映射丢了、角色还在」（要出路）；
        // 一个 bot 都没有是**正常首启**，出错误态只会让人困惑。
        const hasBots = readBotsForRoster(input.dshHome).length > 0
        if (hasBots) {
          return {
            rows: platform,
            pending: [],
            pendingCount: 0,
            reconciling,
            failure: { kind: 'roster-missing', detail: 'no-roster-file' }
          }
        }
      } else if (strict !== 'ok') {
        reconciling = true
        return {
          rows: platform,
          pending: [],
          pendingCount: 0,
          reconciling,
          failure: { kind: 'roster-unavailable', detail: strict }
        }
      }
      try {
        const deps = depsFor('')
        const rows = [
          ...listRosterRoles(deps).map(({ roleId, name, sessionBytes }) => ({ roleId, name, sessionBytes, group: 'roster' as const })),
          ...platform
        ]
        const pending = pendingItems(inspectRoster(deps), rows.map((row) => row.roleId))
        return { rows, pending, pendingCount: pending.length, reconciling }
      } catch (error) {
        // 整份配置读不出来：这不是「某只角色状态不明」，是文件级不可用（架构师 2026-12-11）。
        // 恢复之后进入「还没对账」的窗口，期间界面的「重置」不可点。
        reconciling = true
        return {
          rows: platform,
          pending: [],
          pendingCount: 0,
          reconciling,
          failure: { kind: 'roster-unavailable', detail: error instanceof Error ? error.message : 'unknown' }
        }
      }
    },
    /**
     * 「重建角色配置」：唯一实现是 `rebuildRosterConfig`（原子写 temp+rename、幂等、零删除）。
     * 这里只做两件事：按代码清单与当前 bot 组参数、把结果映射成界面要的形状。
     */
    rebuildConfig: async (): Promise<BypassRosterRebuildResult> => {
      const bots = readBotsForRoster(input.dshHome)
      // 清单 = 12 生肖 + 两只平台角色（祖师爷 / 小道童）：它们同属这份映射，重建时必须一起回填，
      // 否则重建一次会把平台角色的映射弄丢，下一次派活就「找不到角色」。
      const plans = [
        ...buildRosterPlans({ sharedWriting: input.sharedWriting ?? '' }).map((plan) => ({ id: plan.id, name: plan.name })),
        { id: 'channel-bot', name: CHANNEL_BOT_NAME },
        { id: 'chief', name: CHIEF_NAME }
      ]
      const result = await rebuildRosterConfig({
        root: input.root,
        plans,
        bots,
        // 日志绝不能成为这条出路失败的原因（未装配平台日志时 getPlatformLog 会抛）。
        log: (event, fields) => {
          try {
            getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {})
          } catch {
            // 没有日志出口就不记，行为不变。
          }
        }
      })
      if (!result.ok) {
        return { ok: false, failure: { kind: `rebuild-${result.failure.kind}`, detail: result.failure.detail } }
      }
      return { ok: true, roles: result.roleCount, unknownRoles: result.unknownRoles.length }
    },
    previewReset: (roleId) => {
      const deps = depsFor('')
      const preview = previewRoleReset(deps, roleId)
      if (preview === undefined) return { failure: { kind: 'unknown-role', detail: roleId } }
      // 2026-12-10 改口：重置是删掉重来，不再改名，没有 newName 可预告。
      return { ...preview }
    },
    reset: async (roleId) => {
      if (input.sharedWriting === undefined) {
        return { roleId, failure: { kind: 'shared-writing-missing', detail: '' } }
      }
      const url = await input.ensureUrl()
      if (url === null) return { roleId, failure: { kind: 'dsh-unavailable', detail: '' } }
      return await resetRoleSessionsNow(depsFor(url), roleId, label)
    },
    apply: async () => {
      if (input.sharedWriting === undefined) {
        return { retired: 0, created: 0, pending: [], failure: { kind: 'shared-writing-missing', detail: '' } }
      }
      const url = await input.ensureUrl()
      if (url === null) return { retired: 0, created: 0, pending: [], failure: { kind: 'dsh-unavailable', detail: '' } }
      return await applyRosterNow(depsFor(url))
    }
  }
}

/**
 * 严格读一次花名册文件：`missing`（没有这个文件，正常首启）/ `ok` / 错误原文（文件在但读不出来）。
 * 为什么不用 `readRosterFile`：它对「文件不存在」与「文件坏」都回 null，这里必须分开——
 * 前者是正常首启，后者是整份配置不可用。
 */
function strictRosterFileRead(root: string): 'ok' | 'missing' | string {
  try {
    const path = rosterMapPath(root)
    if (!existsSync(path)) return 'missing'
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object') return 'not-an-object'
    return 'ok'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** 检查项的 kind → 界面那一格说的话（'channel-bot' 就是祖师爷的人设/权限变了）。 */
function changesOf(kind: RosterPendingItem['kind']): BypassPendingItem['changes'][number][] {
  switch (kind) {
    case 'instructions':
    case 'channel-bot':
      return ['instructions']
    case 'avatar':
      return ['avatar']
    case 'create':
      return ['create']
    case 'retire':
      return ['retire']
  }
}

/**
 * 待应用明细：同一角色多项合成一条，`listed` 说明它在不在下方那 12 行里。
 * 今天检查项来自 `inspectRoster`（人设/头像/建/退役/祖师爷）；能力与工具清单的差异在启动时
 * 已由快照比对自动应用，走到这里说明那次应用失败了——那一档由启动日志记，不在这里重复算。
 */
export function pendingItems(
  items: readonly RosterPendingItem[],
  listedRoleIds: readonly string[]
): BypassPendingItem[] {
  const listed = new Set(listedRoleIds)
  const merged = new Map<string, { name: string; changes: Set<BypassPendingItem['changes'][number]> }>()
  for (const item of items) {
    const entry = merged.get(item.roleId) ?? { name: item.name, changes: new Set() }
    for (const change of changesOf(item.kind)) entry.changes.add(change)
    merged.set(item.roleId, entry)
  }
  return [...merged.entries()].map(([roleId, entry]) => ({
    roleId,
    name: entry.name,
    changes: [...entry.changes],
    listed: listed.has(roleId)
  }))
}

/** 只给测试与调试：花名册映射当前指向（不暴露给渲染层）。 */
export function readRosterMapForDiagnostics(root: string): Readonly<Record<string, string>> {
  return readRosterMap(root)
}
