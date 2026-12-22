/**
 * 本能力支持的解读 / 评分语言（自持两值联合，架构师 2026-12-20 裁定）。
 *
 * 平台界面语言的联合形状与 `AnalysisProseLanguage` 相同（`zh-CN / en-US`）；能力包不得依赖
 * `@platform/settings`（G14），所以 `toNewsLanguage` 以平台 `AnalysisProseLanguage`（非 settings
 * 契约）做穷尽映射（switch + never）；平台若给界面语言加第三种值，装配处传参即编译红。
 * 同一个概念只用这一个联合：评分、合格判据、分析提示词都由此取。
 */
import type { AnalysisProseLanguage } from '@platform/ai/analysis-run/contracts/analysisOutput'

export const NEWS_LANGUAGES = Object.freeze(['zh-CN', 'en-US'] as const)

export type NewsLanguage = (typeof NEWS_LANGUAGES)[number]

/** 平台界面语言 → 本能力解读 / 评分语言（穷尽映射，未知值留给编译期；运行期不会到达）。 */
export function toNewsLanguage(language: AnalysisProseLanguage): NewsLanguage {
  switch (language) {
    case 'zh-CN':
      return 'zh-CN'
    case 'en-US':
      return 'en-US'
    default: {
      const never: never = language
      return never
    }
  }
}
