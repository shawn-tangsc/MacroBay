/**
 * 把平台契约（`@platform/home/contracts`，双语）投影成渲染用的**单语**形状。
 *
 * 这是唯一一处「多语言」解释：引擎、布局、组件都只吃 string，不再关心语言；切语言时整页重算一次，
 * 动画状态随之重建（静态快照下没有需要保活的输入）。
 *
 * 形状与契约**逐字段同构**，只有 `LocalizedText → string` 这一处差别：字段名、枚举值一律照抄，
 * 所以这里不是第二套形状，只是一个语言投影。
 */
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type {
  HomeDutyStrip,
  HomeFloat,
  HomeFlow,
  HomeFlowTone,
  HomeRole,
  HomeRoleKind,
  HomeRoleStatus,
  HomeScreenSnapshot,
  HomeTask,
  HomeTaskTone,
  HomeTerminalLine,
  HomeTerminalPartKind
} from '@platform/home/contracts'
import type { LocalizedText } from '@platform/product-manifest'

export type ResolvedHomeRole = Omit<HomeRole, 'name' | 'roleTitle' | 'channels'> & {
  name: string
  roleTitle: string
  channels?: readonly string[]
  /** 岗位所属能力 id（真实名册带出；固定席位没有）。首页节点据此打开该能力的隐藏页。 */
  capabilityId?: string
}

export type ResolvedHomeTask = Omit<HomeTask, 'actorName' | 'job' | 'badge' | 'tokenLabel' | 'title' | 'note'> & {
  actorName: string
  job: string
  badge: string
  tokenLabel?: string
  /** 当日分组 token 合计用：该任务 input+output 的原始数值（缺 input/output 时缺省）。 */
  tokenTotal?: number
  title?: string
  note?: string
}

export type ResolvedHomeFlow = Omit<HomeFlow, 'label' | 'title'> & { label: string; title: string }

export type ResolvedHomeFloat = Omit<HomeFloat, 'text'> & { text: string }

export type ResolvedHomeDuty = Omit<HomeDutyStrip, 'label' | 'facts'> & { label: string; facts: readonly string[] }

export type ResolvedHomeTerminalPart = Readonly<{ kind: HomeTerminalPartKind; text: string }>

export type ResolvedHomeTerminalLine = Readonly<{
  text: string
  /** §9.18 行发生时刻（读者时区；当天 HH:mm:ss、非当天 MM-DD HH:mm）；不是渲染/到达时刻。 */
  time?: string
  roleColor?: string
  routine?: true
  parts?: readonly ResolvedHomeTerminalPart[]
}>

export type ResolvedHomeScreen = {
  title: string
  terminalTitle: string
  terminalIntro: readonly ResolvedHomeTerminalLine[]
  duty: ResolvedHomeDuty
  usage: { title: string; meta: string }
  roles: readonly ResolvedHomeRole[]
  tasks: readonly ResolvedHomeTask[]
  /** 任务列表一条可见任务都没有、但隐藏的固定角色记录确实存在（面板级一行说明，替掉空态）。 */
  tasksHiddenFixedRoles?: true
  flows: readonly ResolvedHomeFlow[]
  floats?: readonly ResolvedHomeFloat[]
  externalLinks?: readonly string[]
}

export function pickHomeText(text: LocalizedText, language: AppLanguage): string {
  return text[language]
}

/** 语义化别名，避免调用方在类型位置写 `HomeRoleKind` 时误以为是契约里的双语版。 */
export type ResolvedRoleKind = HomeRoleKind
export type ResolvedRoleStatus = HomeRoleStatus
export type ResolvedFlowTone = HomeFlowTone
export type ResolvedTaskTone = HomeTaskTone
export type ResolvedTerminalPartKind = HomeTerminalPartKind

export function resolveHomeScreen(screen: HomeScreenSnapshot, language: AppLanguage): ResolvedHomeScreen {
  const text = (value: LocalizedText): string => pickHomeText(value, language)
  const roles = screen.roles.map<ResolvedHomeRole>((role) => ({
    id: role.id,
    kind: role.kind,
    status: role.status,
    accent: role.accent,
    ...(role.roleColor === undefined ? {} : { roleColor: role.roleColor }),
    name: text(role.name),
    roleTitle: text(role.roleTitle),
    ...(role.avatarUrl === undefined ? {} : { avatarUrl: role.avatarUrl }),
    ...(role.ordinal === undefined ? {} : { ordinal: role.ordinal }),
    ...(role.channels === undefined ? {} : { channels: role.channels.map(text) }),
    ...(role.usagePercent === undefined ? {} : { usagePercent: role.usagePercent })
  }))
  const tasks = screen.tasks.map<ResolvedHomeTask>((task) => ({
    id: task.id,
    day: task.day,
    time: task.time,
    actorName: text(task.actorName),
    job: text(task.job),
    badge: text(task.badge),
    ...(task.actorId === undefined ? {} : { actorId: task.actorId }),
    ...(task.tone === undefined ? {} : { tone: task.tone }),
    ...(task.tokenLabel === undefined ? {} : { tokenLabel: text(task.tokenLabel) }),
    ...(task.title === undefined ? {} : { title: text(task.title) }),
    ...(task.note === undefined ? {} : { note: text(task.note) })
  }))
  const flows = screen.flows.map<ResolvedHomeFlow>((flow) => ({
    kind: flow.kind,
    label: text(flow.label),
    title: text(flow.title),
    ...(flow.from === undefined ? {} : { from: flow.from }),
    ...(flow.to === undefined ? {} : { to: flow.to }),
    ...(flow.tone === undefined ? {} : { tone: flow.tone }),
    ...(flow.toStatus === undefined ? {} : { toStatus: flow.toStatus })
  }))
  return Object.freeze({
    title: text(screen.title),
    terminalTitle: text(screen.terminalTitle),
    terminalIntro: screen.terminalIntro.map<ResolvedHomeTerminalLine>((line) => ({
      text: text(line.text),
      ...(line.time === undefined ? {} : { time: line.time }),
      ...(line.roleColor === undefined ? {} : { roleColor: line.roleColor }),
      ...(line.routine === true ? { routine: true as const } : {}),
      ...(line.parts === undefined
        ? {}
        : { parts: line.parts.map((part) => ({ kind: part.kind, text: text(part.text) })) })
    })),
    duty: {
      label: text(screen.duty.label),
      facts: screen.duty.facts.map(text),
      ...(screen.duty.actorId === undefined ? {} : { actorId: screen.duty.actorId })
    },
    usage: { title: text(screen.usage.title), meta: text(screen.usage.meta) },
    roles: Object.freeze(roles),
    tasks: Object.freeze(tasks),
    flows: Object.freeze(flows),
    ...(screen.floats === undefined
      ? {}
      : {
          floats: screen.floats.map<ResolvedHomeFloat>((float) => ({
            text: text(float.text),
            ...(float.follow === undefined ? {} : { follow: float.follow }),
            ...(float.dx === undefined ? {} : { dx: float.dx }),
            ...(float.dy === undefined ? {} : { dy: float.dy }),
            ...(float.tone === undefined ? {} : { tone: float.tone })
          }))
        }),
    ...(screen.externalLinks === undefined ? {} : { externalLinks: screen.externalLinks })
  })
}
