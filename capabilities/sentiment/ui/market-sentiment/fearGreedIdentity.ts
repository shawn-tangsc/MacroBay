import type { IdentityBadgeData } from '@platform/ui/components/identity-badge'

import { resolveSentimentText, type SentimentTextLanguage } from '../../i18n'

/**
 * 寅虎的卡头身份数据（能力包自有身份；平台的 IdentityBadge 只负责画）。
 * 颜色 token `--mi-badge-fear-greed` 由产品主题 CSS 提供；标签走包内文案。
 */
export function fearGreedIdentity(language: SentimentTextLanguage): IdentityBadgeData {
  return {
    shape: 'circle',
    emoji: '🐯',
    color: '--mi-badge-fear-greed',
    label: resolveSentimentText(language, 'pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.fear-greed')
  }
}
