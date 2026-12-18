import type { LocalizedText } from '../product-manifest'

/**
 * 能力包声明（`capabilities/<id>/capability.manifest.ts`）的公共形状。
 *
 * 只有数据：不持有函数实现；模块引用写成 `{ module, export }` 或包内相对路径，由生成的
 * `capabilities/generated/capabilityRegistry.ts` 用 `() => import(...)` 懒加载。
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
}>

export type CapabilityEntrypointDeclaration = Readonly<{
  id: string
  access: CapabilityAccess
  summary?: LocalizedText
  contract?: Readonly<{ input: string; output: string }>
  handler?: string | CapabilityModuleRef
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

export type CapabilitySourceDeclaration = Readonly<{
  id: string
  source: string
  endpoint: string
  cadence?: string
  parser?: string | CapabilityModuleRef
}>

export type CapabilityJobDeclaration = Readonly<{
  id: string
  trigger?: Readonly<{ kind: string; intervalMs?: number; anchor?: string }>
  handler?: string | CapabilityModuleRef
}>

export type CapabilityTextsDeclaration = Readonly<{
  module: string
}>

export interface CapabilityManifest {
  id: string
  version: number
  name: LocalizedText
  summary?: LocalizedText
  dependsOn?: readonly string[]
  sources?: readonly CapabilitySourceDeclaration[]
  agents: readonly CapabilityAgentDeclaration[]
  entrypoints?: readonly CapabilityEntrypointDeclaration[]
  internalTools?: readonly CapabilityEntrypointDeclaration[]
  cards?: readonly CapabilityCardDeclaration[]
  surfaces?: readonly CapabilitySurfaceDeclaration[]
  jobs?: readonly CapabilityJobDeclaration[]
  texts?: CapabilityTextsDeclaration
}

/**
 * 生成注册表里每个能力包的一行：声明本身 + 懒加载入口（不含实现）。
 * 没有任何模块引用时对应的 loader 字段缺席（不生成空对象噪音）。
 */
export interface GeneratedCapabilityEntry {
  id: string
  declaration: CapabilityManifest
  /** 声明模块本身（`capability.manifest.ts`）。 */
  load: () => Promise<unknown>
  loadAgentPersonas?: Readonly<Record<string, () => Promise<unknown>>>
  loadEntrypointHandlers?: Readonly<Record<string, () => Promise<unknown>>>
  loadCardComponents?: Readonly<Record<string, () => Promise<unknown>>>
  loadCardDetails?: Readonly<Record<string, () => Promise<unknown>>>
  loadSurfaceComponents?: Readonly<Record<string, () => Promise<unknown>>>
  loadJobHandlers?: Readonly<Record<string, () => Promise<unknown>>>
  loadSourceParsers?: Readonly<Record<string, () => Promise<unknown>>>
}
