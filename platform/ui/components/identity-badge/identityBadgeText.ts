import { useCallback } from 'react'

import type { AppLanguage } from '../../../settings/schema/appSettings'
import { useShellLanguage } from '../../shell/ShellLanguageContext'

/**
 * 身份徽记自己的文案表，就一句：身份名与标题之间的分隔符。
 *
 * 为什么归组件：调用方交进来的是**身份数据**（形状 / emoji / 色 token / 名字），
 * 名字与标题之间那一段排版符号不是身份的一部分。若让每个调用方各拼一份，同一枚徽记
 * 在两张卡上就会出现两种间距（一边「子鼠·卡名」一边「子鼠 · 卡名」）。所以它和
 * `drawerText` / `cardStatusLightText` 同一个位置：句子归 `platform/ui`，不进产品词表，
 * 也不许调用方覆盖。
 *
 * 两语同值：它是标点（前后各一个空格），不是词。翻译要改的只有界面语言里的用词，不是它。
 */

export const IDENTITY_BADGE_SEPARATOR_KEY = 'ui.identityBadge.separator' as const

type IdentityBadgeTextKey = typeof IDENTITY_BADGE_SEPARATOR_KEY

const ZH_CN: Record<IdentityBadgeTextKey, string> = { 'ui.identityBadge.separator': ' · ' }
const EN_US: Record<IdentityBadgeTextKey, string> = { 'ui.identityBadge.separator': ' · ' }

const COPY: Record<AppLanguage, Record<IdentityBadgeTextKey, string>> = { 'zh-CN': ZH_CN, 'en-US': EN_US }

/** 纯函数：给定语言返回分隔符。兜底取中文，不会返回空串（空串会把名字和标题粘在一起）。 */
export function resolveIdentityBadgeText(
  language: AppLanguage,
  key: IdentityBadgeTextKey = IDENTITY_BADGE_SEPARATOR_KEY
): string {
  return COPY[language]?.[key] ?? ZH_CN[IDENTITY_BADGE_SEPARATOR_KEY]
}

/** 组件自己用的入口：语言取自壳层，调用方不传、也不许覆盖。 */
export function useIdentityBadgeText(): (key?: IdentityBadgeTextKey) => string {
  const language = useShellLanguage()
  return useCallback(
    (key: IdentityBadgeTextKey = IDENTITY_BADGE_SEPARATOR_KEY) => resolveIdentityBadgeText(language, key),
    [language]
  )
}
