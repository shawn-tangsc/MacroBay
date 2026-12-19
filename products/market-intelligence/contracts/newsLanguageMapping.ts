import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { NewsLanguage } from '@capabilities/intelligence'

/**
 * 平台界面语言 → 情报能力的解读 / 评分语言（架构师 2026-12-20 裁定）。
 *
 * 能力包自持两值联合、不得 import `@platform/settings`（G14）；产品在语言进入装配处做穷尽映射，
 * 平台加第三种语言时由 `never` 兜底在装配源头编译红，而不是悄悄落进能力包的联合。
 */
export function toNewsLanguage(language: AppLanguage): NewsLanguage {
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
