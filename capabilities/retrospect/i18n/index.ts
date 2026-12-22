/**
 * 午马两语文案入口（manifest `texts.module` 指向本文件）。
 */
import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  localizedRetrospectText,
  resolveRetrospectText,
  retrospectText,
  type RetrospectLanguage
} from './tables'

export * from './tables'

export function useRetrospectTextKey(): (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string {
  const language = useShellLanguage()
  return useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveRetrospectText(language as RetrospectLanguage, key, params),
    [language]
  )
}

export function useRetrospectText(): Readonly<{
  language: RetrospectLanguage
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string
  localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) => string
}> {
  const language = useShellLanguage()
  return useMemo(() => {
    const typed = language as RetrospectLanguage
    return Object.freeze({
      language: typed,
      t: (key: string, params?: Readonly<Record<string, string | number>>) =>
        resolveRetrospectText(typed, key, params),
      localize: (text: Readonly<{ 'zh-CN': string; 'en-US': string }>) =>
        localizedRetrospectText(typed, text)
    })
  }, [language])
}

export { retrospectText }
