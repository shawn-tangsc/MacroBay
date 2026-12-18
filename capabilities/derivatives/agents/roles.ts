/**
 * 戌狗（合约赌坊）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；漂移由产品侧
 * `derivativesPackageManifest.test.ts` 逐项对齐（id / role / 技能）。
 */
export type DerivativesAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  /** 头像：manifest 声明的相对路径（`assets/avatars/...`）。 */
  avatar?: string
  order?: number
  /** 技能 id：解析到本包 `skills/` 或 `capabilities/shared-skills/`。 */
  skills?: readonly string[]
}>

export const DERIVATIVES_DOG_AGENT_ID = 'zodiac-dog'

export const derivativesAgentDeclarations: readonly DerivativesAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: DERIVATIVES_DOG_AGENT_ID, role: 'lead' as const,
    title: Object.freeze({ 'zh-CN': '戌狗', 'en-US': 'Dog' }),
    roleTitle: Object.freeze({ 'zh-CN': '合约赌坊', 'en-US': 'Contract desk' }),
    color: 'teal', avatar: 'assets/avatars/zodiac-dog.jpg', order: 1100,
    skills: Object.freeze(['positioning'])
  })
])
