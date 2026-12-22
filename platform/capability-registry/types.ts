import type { LocalizedText, ProductAgentToolApprovalMode } from '../product-manifest'
import type { NotificationEventDeclaration, NotificationEventPolicyEntry } from '../notifications/contracts/notificationEventCatalog'
import type { CapabilityJobDeclaration } from '../jobs/contracts/capabilityJobs'

export type { CapabilityJobDeclaration } from '../jobs/contracts/capabilityJobs'

/**
 * 能力包声明（`capabilities/<id>/capability.manifest.ts`）的公共形状。
 *
 * 只有数据：不持有函数实现；模块引用写成 `{ module, export }` 或包内相对路径。
 * 生成的注册表只携带声明本身（id + declaration），不再生成 loader。
 */
export type CapabilityAccess = 'public' | 'internal'
export type CapabilityAgentRole = 'lead' | 'deputy'

export type CapabilityModuleRef = Readonly<{
  module: string
  export: string
}>

export type CapabilityAgentDeclaration = Readonly<{
  id: string
  role: CapabilityAgentRole
  /** 小弟的主人：必须是同包唯一 lead 的 id。 */
  owner?: string
  title?: LocalizedText
  /** 完整显示名（如「子鼠 · 行情观察台」「白鳞 · 选题」）；DSH 生成与 persona 兜底用，逐字沿用角色行。 */
  displayTitle?: string
  /** 岗位名（如「事件监听台」，两语都给）；首页/殿角色卡副标题。 */
  roleTitle?: LocalizedText
  color?: string
  /** 名册排序（lead 之间按它排；deputy 不占格）。 */
  order?: number
  summary?: LocalizedText
  /** 人设模块：包内相对路径或模块引用。 */
  persona?: string | CapabilityModuleRef
  /** 头像：相对仓库根的 `assets/...` 路径。 */
  avatar?: string
  /** 技能 id（解析到本包 `skills/` 或 `capabilities/shared-skills/`）。 */
  skills?: readonly string[]
  /** 可调用入口 id；可跨包引用 `public` 入口，不能引用 `internal`。 */
  tools?: readonly string[]
  /** 角色说明（DSH 生成用，逐字沿用角色行）。 */
  description?: string
  /** 专职写手的写法差异句（DSH 生成用）。 */
  personaLine?: string
  /** 小弟分类（固定枚举；DSH 生成用）。 */
  category?: 'evidence' | 'verify' | 'fetch' | 'digest'
  /** DSH 内置出网工具（裸名；DSH 生成用）。 */
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  /** 改名前的旧显示名（认领迁移用；DSH 生成用）。 */
  previousNames?: readonly string[]
  /** 是否启动时建常驻 bot（缺省 true；DSH 生成用）。 */
  seedOnStartup?: boolean
  /** 侧栏分组形态（DSH 生成用）。 */
  groupKind?: 'owner' | 'deputy'
}>

export type CapabilityEntrypointDeclaration = Readonly<{
  id: string
  access: CapabilityAccess
  summary?: LocalizedText
  contract?: Readonly<{ input: string; output: string }>
  handler?: string | CapabilityModuleRef
  /** 能力工具元数据（§4.1.4.1）：toolName = entrypoint id；productId 由平台补。 */
  tool?: CapabilityToolDeclaration | CapabilityModuleRef
}>

/** 工具在能力发现清单里的展示分组；缺省归 `query`。 */
export type CapabilityDiscoveryDomain =
  | 'query'
  | 'source-config'
  | 'calendar'
  | 'translation'
  | 'cross-asset'
  | 'operations'

export type CapabilityToolDeclaration = Readonly<{
  description: string
  title?: LocalizedText
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
  schemaVersion: number
  readOnly: boolean
  requiresTemporalBoundary: boolean
  timeoutMs?: number
  maxOutputBytes?: number
  requiresApproval: ProductAgentToolApprovalMode
  /** 迁移期保留现网 handlerId 后缀；缺省取 entrypoint id。 */
  handlerKey?: string
  /** 能力发现清单（describe_capabilities）里的分组；不写住这里就得在产品再抄一份映射。 */
  discoveryDomain?: CapabilityDiscoveryDomain
}>

export type CapabilityCardDeclaration = Readonly<{
  id: string
  /** 卡片组件：包内相对路径或模块引用。 */
  component?: string | CapabilityModuleRef
  detail?: string | CapabilityModuleRef
  data?: Readonly<{ entrypoint?: string; entrypoints?: readonly string[] }>
}>

export type CapabilitySurfaceDeclaration = Readonly<{
  id: string
  kind: 'drawer' | 'panel'
  title?: LocalizedText
  component?: string | CapabilityModuleRef
  data?: Readonly<{ entrypoint?: string; entrypoints?: readonly string[] }>
  primary?: boolean
}>

/**
 * 一次性窗口入口声明（设计 §4.1.21）：全局身份 = `<capabilityId>.<id>`，由生成器拼；
 * 组件 `component` 为包内 `{ module, export }`，导出必须从本包 `ui/index.ts` 转出。
 */
export type CapabilityWindowEntryDeclaration = Readonly<{
  /** 能力内唯一 id（kebab-case）。 */
  id: string
  component: CapabilityModuleRef
}>

export type CapabilitySourceDeclaration = Readonly<{
  sourceId: string
  providerId: string
  endpoint?: string
  cadence?: string
  parser?: string | CapabilityModuleRef
  catalogOrder?: number
  providerOrder?: number
  catalog?: Readonly<Record<string, unknown>>
  provider: Readonly<Record<string, unknown>>
}>

/** 能力持有哪些通知事件声明（平台目录按启用能力聚合）。 */
export type CapabilityNotificationsDeclaration = Readonly<{
  events?: readonly NotificationEventDeclaration[]
  approval?: Readonly<Record<string, NotificationEventPolicyEntry>>
}>

export type CapabilityTextsDeclaration = Readonly<{
  module: string
}>

/**
 * 能力 runtime 配置出口（设计 §4.1.17）：平台自动装配按 capability.manifest 的声明调用
 * `configure<Capability>Runtime(ports)`；平台不认识能力领域类型，只把平台端口交给这个入口。
 * 声明只写模块引用（包内相对路径 + 导出名），生成器校验文件存在并汇总到 capabilityAssembly。
 */
export type CapabilityRuntimeDeclaration = Readonly<{
  configure: CapabilityModuleRef
  /** Capability ids whose read ports this runtime reads (validated in the generated assembly). */
  reads?: readonly string[]
}>

/**
 * 能力分析钩子声明：包的 `analysis/hooks.ts` 导出 `readonly AnalysisCapabilityHookContribution[]`，
 * 生成器按此聚合出 `capabilities/generated/capabilityAnalysisHooks.ts`（平台不 import 能力）。
 */
export type CapabilityAnalysisDeclaration = Readonly<{
  hooks: CapabilityModuleRef
  /**
   * S2 逐身份切换声明：能力自己的 `analysis/hooksSwitch.ts` 导出 `readonly { analysisId }[]`。
   * 生成器校验每个 analysisId 都已在该能力的 hooks 注册表中，并汇总成
   * `capabilities/generated/analysisHooksSwitches.ts`；开关只改能力自己的文件即可生效。
   */
  hooksSwitch?: CapabilityModuleRef
}>

/** 生成物里的单条 S2 切换身份（capabilityId 由生成器按所属能力补齐）。 */
export type CapabilityAnalysisHooksSwitch = Readonly<{
  capabilityId: string
  analysisId: string
}>

/**
 * 能力包设置界面的声明（设计 §3.4.4）：
 * - `component` 必须位于本包 `./settings/` 下且文件真实存在；
 * - `sources` 可选：缺省＝非源项类设置（AI/处理设置、提醒、日报设置等）；给了则只能引用
 *   本包 manifest `sources` 里的源项 id（owner 只认那一张表），且一个源项只能被一个设置面声明。
 */
export type CapabilitySettingDeclaration = Readonly<{
  id: string
  title?: LocalizedText
  component: string
  sources?: readonly string[]
}>

export type CapabilityIpcDeclaration = Readonly<{
  module: string
  export: string
  methods?: readonly string[]
  channel?: string
  handler?: string
}>

export interface CapabilityManifest {
  id: string
  /** Common capabilities are always enabled and run before product capabilities. */
  kind?: 'common'
  version: number
  name: LocalizedText
  summary?: LocalizedText
  dependsOn?: readonly string[]
  sources?: readonly CapabilitySourceDeclaration[]
  settings?: readonly CapabilitySettingDeclaration[]
  agents: readonly CapabilityAgentDeclaration[]
  entrypoints?: readonly CapabilityEntrypointDeclaration[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  cards?: readonly CapabilityCardDeclaration[]
  surfaces?: readonly CapabilitySurfaceDeclaration[]
  windowEntries?: readonly CapabilityWindowEntryDeclaration[]
  jobs?: readonly CapabilityJobDeclaration[]
  texts?: CapabilityTextsDeclaration
  notifications?: CapabilityNotificationsDeclaration
  analysis?: CapabilityAnalysisDeclaration
  runtime?: CapabilityRuntimeDeclaration
  /** In-process read ports (not IPC): module reference exporting the capability read-port object. */
  readPorts?: CapabilityModuleRef
  ipc?: CapabilityIpcDeclaration | readonly CapabilityIpcDeclaration[]
}

/**
 * 生成注册表里每个能力包的一行：只有 id 与声明本身（不含实现、不带 loader）。
 * 声明里的模块引用由构建期校验；消费者出现时再按需生成只给该消费者的入口文件。
 */
export interface GeneratedCapabilityEntry {
  id: string
  declaration: CapabilityManifest
}

/** 能力包智能体完整角色行（C8）；能力侧经 shared-contracts 转出。 */
export type CapabilityAgentRoleRow = Readonly<{
  /** 徽记表的键（模块 id 或非模块档名）。 */
  zodiacKey: string
  emoji: string
  zh: string
  en: string
  agentId: string
  title: string
  description: string
  /** 结构化身份（只给 12 只生肖）。 */
  beastAge?: number
  formAge?: number
  heightCm?: number
  /** 管什么（模块名，如「事件监听台」），与 title 第二段一致。 */
  moduleName?: string
  /** 岗位名的英文（首页/殿角色卡副标题的另一语）。 */
  moduleNameEn?: string
  /** 未启用的那两只（午马/亥猪）为 false；其余不填即视为启用。 */
  enabled?: boolean
  /** 挂给这个角色的技能（带 `-skill-vN` 的注册 id）。 */
  skillIds: readonly string[]
  tools: readonly string[]
  /** 侧栏排序键（字符串，保持旧表口径）。 */
  order: string
  personaLine?: string
  ownerAgentId?: string
  category?: 'evidence' | 'verify' | 'fetch' | 'digest'
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  previousNames?: readonly string[]
  seedOnStartup?: boolean
  groupKind?: 'owner' | 'deputy'
  color?: string
  /** 头像素材（相对仓库根；能力声明里也有一份）。 */
  avatar?: string
}>
