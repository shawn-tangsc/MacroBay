import type { AppLanguage } from '@platform/settings/schema/appSettings'

/** 这一屏要的四条能力；`null` = 桥不在（按「能力未接通」渲染，不给假按钮）。 */
/**
 * 一条「待应用」明细：谁、变了什么。
 *
 * 为什么不是一个数字：今晚用户看到「清单待应用 1 项」时，下面 12 行里根本没有那一只
 * （祖师爷不在这个列表里）——他既不知道是谁，也不知道变了什么，无处可查。
 * 明细由主进程给（它才知道 diff），界面只负责念出来。
 */
export type AgentRolePendingChange = {
  roleId: string
  name: string
  changes: readonly ('instructions' | 'capabilities' | 'tools')[]
}

export type AgentRolesBridge = {
  list: () => Promise<{
    rows: readonly {
      roleId: string
      name: string
      sessionBytes: number | undefined
      /** 平台角色（祖师爷 / 小道童）单独一组：分组依据由主进程给，界面不手抄名单。 */
      group?: 'roster' | 'platform'
      /** 这只上次是不是因为能力/工具变更被重建过；有值才在行内说一句事实。 */
      rebuiltReason?: 'capabilities' | 'tools'
    }[]
    /**
     * 明细数组是目标形状；`number` 只为兼容还没升级的主进程（两边落地有先后），
     * 主进程给数组后这里直接念明细。
     */
    pending: readonly AgentRolePendingChange[] | number
    /** 恢复后、第一次对账完成前为 true：重置要禁用，并给一句可读原因。 */
    reconciling?: boolean
    failure?: { kind: string; detail: string; reason?: 'missing' | 'unreadable' }
  }>
  previewReset: (roleId: string) => Promise<
    {
      name: string
      sessionBytes: number | undefined
      /** 会话里有多少条消息；拿不到就不给（界面写「条数未知」，不许写 0）。 */
      messageCount?: number
    } | { failure: { kind: string; detail: string } }
  >
  reset: (roleId: string) => Promise<{
    roleId: string
    renamedTo?: string
    createdBotId?: string
    failed?: { stage: 'rename' | 'create' | 'avatar'; detail: string }
    failure?: { kind: string; detail: string }
  }>
  apply: () => Promise<{
    retired: number
    created: number
    failure?: { kind: string; detail: string }
  }>
  /**
   * 用代码里的花名册清单**重写配置文件**：不删 bot、不删会话、不改人设。
   * 这是「配置读不出来」那个状态下唯一的出路。
   */
  rebuildConfig: () => Promise<
    { ok: true; roles: number; unknownRoles?: readonly string[] } | { ok: false; failure: { kind: string; detail: string } }
  >
}

/**
 * 从 preload 取桥。取不到就返回 `null`——这一屏必须能把「改不了」画成一个明确状态，
 * 而不是画一个点了没反应的按钮。
 */
export function readAgentRolesBridge(): AgentRolesBridge | null {
  const bridge = (window as unknown as { platform?: { bypassRoles?: AgentRolesBridge } }).platform?.bypassRoles
  return bridge ?? null
}

export type AgentRoleRow = {
  roleId: string
  name: string
  sessionBytes: number | undefined
  group?: 'roster' | 'platform'
  rebuiltReason?: 'capabilities' | 'tools'
}

export type AgentRolesViewState =
  | { status: 'loading' }
  | { status: 'not-wired' }
  | { status: 'error' }
  /** 配置读不出来 / 还没建立：整屏一条状态，DOM 里不许有角色行。 */
  | { status: 'unavailable'; reason: 'missing' | 'unreadable' }
  | {
      status: 'ready'
      rows: readonly AgentRoleRow[]
      pending: readonly AgentRolePendingChange[] | number
      reconciling: boolean
    }

export type AgentRolesLanguage = AppLanguage
