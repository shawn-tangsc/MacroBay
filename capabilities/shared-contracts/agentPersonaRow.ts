/**
 * 能力包智能体的人设行（C8）：每包的 12 生肖主代理人各自在本包 `agents/persona.ts` 带一段
 * 中英文人设散文与结构化身份字段；产品侧只保留派生聚合，不再持有总表。
 */
export type CapabilityAgentPersona = Readonly<{
  agentId: string
  /** 干支两字，与 `role.title` 的前缀必须一致。 */
  zodiac: string
  /** 神兽年龄（岁），正文按「（{n} 岁）」写。 */
  beastAge: number
  /** 化形后看起来多大（岁）。 */
  lookAge: number
  height: number
  gender: '女' | '男'
  zh: string
  en: string
}>
