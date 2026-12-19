/**
 * 能力包智能体完整角色行（C8）：每个包在自己 `agents/roles.ts` 里带着本包主代理人/小弟的全部元数据，
 * 产品与构建脚本只经各包公开入口取，不再在产品侧维护一张 22 行总表。
 *
 * 字段与产品原 `contracts/agentRoles.ts` 的 `AgentRole` 一一对应；manifest 里的 `agents[]` 是它给
 * 平台注册表/壳显示用的投影（id、role、title、roleTitle、color、order、skills）。
 */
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
  toolIds: readonly string[]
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
