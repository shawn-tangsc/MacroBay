/**
 * 申猴处理档最小命名层（r57 P1-4，2026-12-25）。
 *
 * 只做四档的命名与默认指向，不引入用户配置、不新增存储、不改变任何行为：
 * - `news`：新闻第一问（newsWeightedScoreQuestion）+ 判读题（newsRoundQuestions/Combined）；
 * - `hot-topic`：热点分类/解读/每日综述题（squareHotTopicsPrompts / squareHotTopicsPatrolRun）；
 * - `blogger-post`：博主帖 lead 判定题（monkeyLeadQuestion）；
 * - `daily-digest`：每日摘要题（P2-6 下一步接；当前无 builder，占位指向现有汇总格式）。
 * 后续要个性化再以 `kind + version` 扩展存储；当前只是防止四档题面各自散落的单一命名层。
 */
export const INTELLIGENCE_PROFILE_KINDS = ['news', 'hot-topic', 'blogger-post', 'daily-digest'] as const
export type IntelligenceProfileKind = (typeof INTELLIGENCE_PROFILE_KINDS)[number]

export type IntelligenceProfile = Readonly<{
  kind: IntelligenceProfileKind
  version: number
  /** 指向现有题面构造器的稳定名（不改行为；后续个性化时由同 kind 的新版本取代）。 */
  promptBuilder: string
  description: string
}>

export const INTELLIGENCE_PROFILES: Readonly<Record<IntelligenceProfileKind, IntelligenceProfile>> = Object.freeze({
  news: Object.freeze({
    kind: 'news',
    version: 1,
    promptBuilder: 'news:weighted-score+rounds',
    description: '新闻判读：第一问权重评分 + 逐问判读 + 突发交接（默认与现状一致）'
  }),
  'hot-topic': Object.freeze({
    kind: 'hot-topic',
    version: 1,
    promptBuilder: 'hot-topic:classify+interpret+patrol',
    description: '热点巡榜：market-info 第一问 + 封闭字段分类 + 三段解读 + 每日综述'
  }),
  'blogger-post': Object.freeze({
    kind: 'blogger-post',
    version: 1,
    promptBuilder: 'blogger-post:lead',
    description: '博主帖：lead 判定题（会不会影响价格交易）'
  }),
  'daily-digest': Object.freeze({
    kind: 'daily-digest',
    version: 1,
    promptBuilder: 'daily-digest:summary',
    description: '每日情报摘要（P2-6 接入，当前不改变任何现有行为）'
  })
})

export function intelligenceProfileOf(kind: IntelligenceProfileKind): IntelligenceProfile {
  return INTELLIGENCE_PROFILES[kind]
}
