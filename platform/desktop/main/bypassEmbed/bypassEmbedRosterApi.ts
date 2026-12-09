import { getPlatformLog } from '../composition/platformCore'
import { getPlatformFetch } from '../../../network/platformFetch'
import { formatShellInstant, resolveSystemTimeZone } from '../../../ui/time/shellTimeFormat'
import {
  applyRosterNow,
  inspectRoster,
  listRosterRoles,
  previewRoleReset,
  resetRenameFor,
  resetRoleSessionsNow,
  type DsBotStartupOnceDeps
} from './bypassEmbedDsBotStartupOnce'
import type { BypassRosterIpcApi } from './bypassEmbedRosterIpc'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'
import { readRosterMap, sessionDirBytes, sessionDirExists } from './bypassEmbedDsBotRoster'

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

export function createBypassRosterIpcApi(input: BypassRosterApiInput): BypassRosterIpcApi {
  const depsFor = (url: string): DsBotStartupOnceDeps => ({
    url,
    dshHome: input.dshHome,
    root: input.root,
    sharedWriting: input.sharedWriting ?? '',
    fetchImpl: getPlatformFetch(),
    sessionExists: (botId) => sessionDirExists(input.dshHome, botId),
    sessionBytes: (botId) => sessionDirBytes(input.dshHome, botId),
    ...(input.chiefAvatar() === undefined ? {} : { chiefAvatar: input.chiefAvatar() }),
    log: (event, fields) => getPlatformLog().log('info', `bypass-embed.${event}`, fields ?? {}),
    warn: (event, fields) => getPlatformLog().log('warn', `bypass-embed.${event}`, fields ?? {})
  })

  /** 改名标签：读者时区、精确到分钟、带 GMT±n（与界面同一份格式化）。 */
  const label = (): string =>
    formatShellInstant(new Date().toISOString(), {
      timeZone: input.getTimeZone() || resolveSystemTimeZone(),
      precision: 'minute'
    })

  return {
    list: () => {
      try {
        const deps = depsFor('')
        return {
          rows: listRosterRoles(deps).map(({ roleId, name, sessionBytes }) => ({ roleId, name, sessionBytes })),
          pending: inspectRoster(deps).length
        }
      } catch (error) {
        return {
          rows: [],
          pending: 0,
          failure: { kind: 'roster-unreadable', detail: error instanceof Error ? error.message : 'unknown' }
        }
      }
    },
    previewReset: (roleId) => {
      const deps = depsFor('')
      const preview = previewRoleReset(deps, roleId)
      if (preview === undefined) return { failure: { kind: 'unknown-role', detail: roleId } }
      const taken = new Set(readBotsForRoster(input.dshHome).map((bot) => bot.name))
      return { ...preview, newName: resetRenameFor(preview.name, label(), taken) }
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

/** 只给测试与调试：花名册映射当前指向（不暴露给渲染层）。 */
export function readRosterMapForDiagnostics(root: string): Readonly<Record<string, string>> {
  return readRosterMap(root)
}
