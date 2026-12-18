/**
 * 申猴（情报黑市）的 agent 声明：1 位主代理人 ＋ 2 只常驻小弟（青尾 · 取数、墨尾 · 提炼）。
 *
 * **纯数据**：不 import 任何实现、不读环境、不做判断——`capability.manifest.ts` 是数据入口。
 * 写校验名册在 C3/C6 之前仍读产品 `contracts/agentRoles.ts`（双轨）；显示名册已从本包声明
 * 经能力注册表构建。漂移由产品侧 `intelligencePackageManifest.test.ts` 逐项对齐
 * （id / role / 主人 / 技能）。
 */
export type IntelligenceAgentDeclaration = Readonly<{
  id: string
  role: 'lead' | 'deputy'
  /** 小弟的主人（`role: 'deputy'` 必填，必须指向本包的一位 `lead`）。 */
  owner?: string
  title?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  roleTitle?: Readonly<{ 'zh-CN': string; 'en-US': string }>
  color?: string
  order?: number
  /** 技能 id：解析到本包 `skills/` 或 `capabilities/shared-skills/`。 */
  skills?: readonly string[]
}>

export const INTELLIGENCE_MONKEY_AGENT_ID = 'zodiac-monkey'

export const intelligenceAgentDeclarations: readonly IntelligenceAgentDeclaration[] = Object.freeze([
  Object.freeze({
    id: INTELLIGENCE_MONKEY_AGENT_ID, role: 'lead' as const,
    title: Object.freeze({ 'zh-CN': '申猴', 'en-US': 'Monkey' }),
    roleTitle: Object.freeze({ 'zh-CN': '情报黑市', 'en-US': 'Intelligence' }),
    color: 'violet', order: 900,
    skills: Object.freeze(['news-sentiment-analysis', 'plain-speech'])
  }),
  Object.freeze({
    id: 'zodiac-monkey-fetch', role: 'deputy' as const, owner: INTELLIGENCE_MONKEY_AGENT_ID,
    title: Object.freeze({ 'zh-CN': '青尾', 'en-US': 'Qingwei' }),
    color: 'violet', order: 901,
    skills: Object.freeze(['news-sentiment-analysis', 'plain-speech'])
  }),
  Object.freeze({
    id: 'zodiac-monkey-digest', role: 'deputy' as const, owner: INTELLIGENCE_MONKEY_AGENT_ID,
    title: Object.freeze({ 'zh-CN': '墨尾', 'en-US': 'Mowei' }),
    color: 'violet', order: 902,
    skills: Object.freeze(['news-sentiment-analysis', 'plain-speech'])
  })
])
