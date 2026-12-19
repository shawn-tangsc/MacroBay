import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { resolveSentimentText } from '@capabilities/sentiment/browser'

import { useProductTextKey } from './productTextKey'

/**
 * 产品文案优先；sentiment 专属键已随能力包搬走，产品表删键后落到包内同一份码表。
 * 与设置页对 derivatives 的处理同一模式：查得到用产品，查不到再问能力包。
 */
export function useProductOrSentimentTextKey(): (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string {
  const language = useShellLanguage()
  const resolveProductText = useProductTextKey()
  return useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveProductText(key, params) || resolveSentimentText(language, key, params),
    [resolveProductText, language]
  )
}
