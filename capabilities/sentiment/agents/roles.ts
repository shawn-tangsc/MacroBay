/**
 * 寅虎（情绪交易所）的 agent 声明：1 位主代理人，没有常驻小弟。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；漂移由产品侧
 * `sentimentPackageManifest.test.ts` 逐项对齐（id / role / 标题 / 排序）。
 *
 * 技能已随 fear-greed 技能搬入本包 `skills/fear-greed`；产品共享表
 * `contracts/agentSkills.ts` 的模块路径行由所有者改到本包入口。
 */
export type SentimentAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  /** 展示顺序（产品角色表的顺序数字，如 300）。 */
  order?: number
  /** 技能 id：解析到本包 `skills/` 或 `capabilities/shared-skills/`。 */
  skills?: readonly string[]
}>

export const SENTIMENT_TIGER_AGENT_ID = 'zodiac-tiger'

export const sentimentAgentDeclarations: readonly SentimentAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: SENTIMENT_TIGER_AGENT_ID, role: 'lead' as const,
    title: Object.freeze({ 'zh-CN': '寅虎', 'en-US': 'Tiger' }),
    roleTitle: Object.freeze({ 'zh-CN': '情绪交易所', 'en-US': 'Sentiment exchange' }),
    color: 'red', order: 300,
    skills: Object.freeze(['fear-greed', 'plain-speech'])
  })
])
