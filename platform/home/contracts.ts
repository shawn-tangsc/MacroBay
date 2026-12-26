/**
 * 首页静态内容的**唯一形状**：产品侧给一份纯常量快照，壳层只按它渲染。
 *
 * 这份形状就是把壳层已落的 `HomeScreenSnapshot`（`4f0162989`）搬到平台，**字段名一律不改**，
 * 只做三处必要更正：
 *  1. 读者可见的串改 `LocalizedText`（否则切英文整页还是中文）；
 *  2. `kind` 的 `chief` / `master` 改 `lead` / `external`（形状不编码「谁是那只」，只说明座位性质）；
 *  3. `masterLinks` 改 `externalLinks`（同一个作用：对外频道连出去的岗位）。
 *
 * 此外不变量：`day` / `time` / `ordinal` 保持纯字符串——静态版是设计稿原文，**不经过平台时钟格式化**；
 * 这是静态期特例，接真实数据时必须换成 ISO + 统一格式化，不许当先例。
 *
 * 本文件只放形状与闭集：不放默认值、不放文案、不放校验逻辑。
 */
import type { LocalizedText } from '../product-manifest'
import { HALL_LINE_PART_KINDS, type HallLinePartKind } from '../agent-hall/contracts/stream'

/** 座位性质（闭集）。只影响节点尺寸与连线分组，不携带业务含义。 */
export const HOME_ROLE_KINDS = ['lead', 'external', 'member'] as const
export type HomeRoleKind = (typeof HOME_ROLE_KINDS)[number]

/**
 * 角色状态（闭集）。显示词由数据给——读者读到的词也属于内容。
 * `idle`（待命）是第五档（2026-12-18 架构师裁定）：没在跑、今天也没有产出的角色不许被画成
 * 「进行中」；老值仍合法，示例快照不必使用新档。
 */
export const HOME_ROLE_STATUSES = ['active', 'busy', 'done', 'offline', 'idle'] as const
export type HomeRoleStatus = (typeof HOME_ROLE_STATUSES)[number]

/** 座位上限 = 舞台槽位表长度；壳侧有一条 `HOME_SLOT_COUNT === HOME_ROLE_LIMIT` 的判据钉住两者相等。 */
export const HOME_ROLE_LIMIT = 14

/** 记录语气（闭集）：普通 / 带用量 / 失败。 */
export const HOME_TASK_TONES = ['default', 'token', 'fail'] as const
export type HomeTaskTone = (typeof HOME_TASK_TONES)[number]

/** 终端行分段类型（闭集，与 zsh 流水同一份分段表）。 */
export const HOME_TERMINAL_PART_KINDS = HALL_LINE_PART_KINDS
export type HomeTerminalPartKind = HallLinePartKind

/** 任务包语气（闭集）。 */
export const HOME_FLOW_TONES = ['default', 'gold', 'mag', 'lime'] as const
export type HomeFlowTone = (typeof HOME_FLOW_TONES)[number]

/** 舞台浮层语气（闭集）。 */
export const HOME_FLOAT_TONES = ['hot', 'gold'] as const
export type HomeFloatTone = (typeof HOME_FLOAT_TONES)[number]

export const HOME_FLOW_KINDS = ['dispatch', 'handoff', 'external'] as const
export type HomeFlowKind = (typeof HOME_FLOW_KINDS)[number]

export interface HomeRole {
  /** 稳定键：任务记录、流程、浮层都靠它指向角色；壳不解释它的字面含义。 */
  id: string
  kind: HomeRoleKind
  name: LocalizedText
  roleTitle: LocalizedText
  status: HomeRoleStatus
  /** 设计色值，只出现在数据里；壳 CSS 读 `--accent`。 */
  accent: string
  /** 角色身份色名（zsh 标题段用；壳层 actorColors 是唯一色值出处）；缺省＝中性。 */
  roleColor?: string
  /** 头像 URL（静态 import 后的产物 URL）；缺省时节点退化，不编造图。 */
  avatarUrl?: string
  /** 节点角标序号（如 `01`）；没有就不画。 */
  ordinal?: string
  /** 对外频道标签（只有 `external` 座会带）。 */
  channels?: readonly LocalizedText[]
  /** 角色卡底部进度条百分比（设计稿固定值）；省略则不画条。 */
  usagePercent?: number
}

export interface HomeTask {
  id: string
  /** 分组日期原文（静态期不格式化）。 */
  day: string
  actorName: LocalizedText
  actorId?: string
  job: LocalizedText
  /** 时刻原文（静态期不格式化）。 */
  time: string
  badge: LocalizedText
  tone?: HomeTaskTone
  tokenLabel?: LocalizedText
  title?: LocalizedText
  note?: LocalizedText
}

export interface HomeTerminalPart {
  kind: HomeTerminalPartKind
  text: LocalizedText
}

export interface HomeTerminalLine {
  text: LocalizedText
  /** §9.18 行发生时刻（已按读者时区格式化；当天 HH:mm:ss、非当天 MM-DD HH:mm）；不是渲染时刻。 */
  time?: string
  /** 标题段角色身份色名（14 色之一）；未知/缺失＝整行中性。 */
  roleColor?: string
  /** 定时采集行整行例行灰。 */
  routine?: true
  /** 规则拒收行：结果词后带完整原因，允许折行、不截断。 */
  wrap?: true
  /** 可选分段：拼接后必须与 text 逐字相同；失败词段单独标红。 */
  parts?: readonly HomeTerminalPart[]
}

export interface HomeFlow {
  kind: HomeFlowKind
  /**
   * 起点角色 id。`external` 类流程**两端都不填**：它从「对外频道」那一格向外发，
   * 位置由座位性质（`kind: 'external'`）定，不由数据指——指错了就是第二套定位实现。
   */
  from?: string
  /** 终点角色 id。`external` 类流程两端都不填（同上）。 */
  to?: string
  label: LocalizedText
  title: LocalizedText
  tone?: HomeFlowTone
  /** 到达后接收方进入的状态；缺省 `busy`（设计里只有一个特殊：编辑部接手后是进行中）。 */
  toStatus?: HomeRoleStatus
}

export interface HomeDutyStrip {
  actorId?: string
  label: LocalizedText
  facts: readonly LocalizedText[]
}

export interface HomeFloat {
  text: LocalizedText
  follow?: string
  dx?: number
  dy?: number
  tone?: HomeFloatTone
}

export interface HomeUsageCopy {
  title: LocalizedText
  meta: LocalizedText
}

export interface HomeScreenSnapshot {
  /**
   * 页面标题（唯一保留的页头文字）。
   *
   * 2026-12-17 用户要求删掉页头装饰：标题旁的强调字、拓扑读数行、舞台左上/右上两处 HUD 都不再有字段——
   * 「不再显示」写进形状，比留一个没人读的可选字段可靠。
   */
  title: LocalizedText
  terminalTitle: LocalizedText
  terminalIntro: readonly HomeTerminalLine[]
  duty: HomeDutyStrip
  usage: HomeUsageCopy
  /** 顺序即座位槽位。 */
  roles: readonly HomeRole[]
  tasks: readonly HomeTask[]
  flows: readonly HomeFlow[]
  floats?: readonly HomeFloat[]
  /** 对外频道直连的岗位 id（画成金色虚线通道）。 */
  externalLinks?: readonly string[]
}
