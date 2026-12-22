import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { resolveNewsroomText, type NewsroomTextLanguage } from '../../i18n/newsroomText'
import { NEWSROOM_KEY_BASE, type NewsroomResolveText } from './newsroomModel'

function stripBase(key: string): string {
  return key.startsWith(`${NEWSROOM_KEY_BASE}.`) ? key.slice(NEWSROOM_KEY_BASE.length + 1) : key
}

/** 能力内解析器：与产品注入的 `resolveText` 同键形（`pages.weMedia.newsroom.*`）。 */
export function resolveNewsroomKeyText(
  language: NewsroomTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  return resolveNewsroomText(language, stripBase(key), params)
}

/** 殿里 surface 入口没有产品注入解析器，由本包按壳层语言自取同一张码表。 */
export function useNewsroomTextResolver(): NewsroomResolveText {
  const language = useShellLanguage()
  return useMemo(
    () => (key, params) => resolveNewsroomKeyText(language as NewsroomTextLanguage, key, params),
    [language]
  )
}
