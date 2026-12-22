import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { resolveBazaarText, type BazaarTextLanguage } from '../../i18n/bazaarText'
import { BAZAAR_KEY_BASE, type BazaarResolveText } from './bazaarModel'

function stripBase(key: string): string {
  return key.startsWith(`${BAZAAR_KEY_BASE}.`) ? key.slice(BAZAAR_KEY_BASE.length + 1) : key
}

/** 能力内解析器：与产品注入的 `resolveText` 同键形（`pages.intelligence.bazaar.*`）。 */
export function resolveBazaarKeyText(
  language: BazaarTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  return resolveBazaarText(language, stripBase(key), params)
}

/** 殿里 surface 入口没有产品注入解析器，由本包按壳层语言自取同一张码表。 */
export function useBazaarTextResolver(): BazaarResolveText {
  const language = useShellLanguage()
  return useMemo(
    () => (key, params) => resolveBazaarKeyText(language as BazaarTextLanguage, key, params),
    [language]
  )
}
