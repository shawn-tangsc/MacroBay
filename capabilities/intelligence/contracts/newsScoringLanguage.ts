/**
 * 兼容别名：语言联合已收成 `contracts/newsLanguage.ts` 的 `NewsLanguage`。
 *
 * 保留这两个旧导出名给既有消费者；新代码直接用 `NewsLanguage`。
 */
export { NEWS_LANGUAGES as NEWS_SCORING_LANGUAGES, type NewsLanguage as NewsScoringLanguage } from './newsLanguage'
