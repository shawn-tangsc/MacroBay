/**
 * 本能力支持的解读 / 评分语言（自持两值联合，架构师 2026-12-20 裁定）。
 *
 * 值的唯一来源是平台 `supportedLanguages`；能力包不得依赖 `@platform/settings`（G14），
 * 所以由产品侧在 `AppLanguage` 进入装配处做穷尽映射 `toNewsLanguage`（switch + never）。
 * 同一个概念只用这一个联合：评分、合格判据、分析提示词都由此取。
 */
export const NEWS_LANGUAGES = Object.freeze(['zh-CN', 'en-US'] as const)

export type NewsLanguage = (typeof NEWS_LANGUAGES)[number]
