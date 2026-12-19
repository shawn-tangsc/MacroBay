import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  resolveSentimentText,
  sentimentText,
  sentimentTextKeys,
  formatSentimentText,
  type SentimentTextLanguage,
  type SentimentTextTables
} from './tables'

export * from './tables'

/**
 * 能力包组件的文案入口：`resolve` 按当前壳层语言查包内码表（查不到返回空串）。
 * manifest 的 `texts.module` 指向这个文件；两语键集相等由包内守卫钉住。
 */
export type SentimentTextRuntime = Readonly<{
  language: SentimentTextLanguage
  text: SentimentTextTables
  resolve: (key: string, params?: Readonly<Record<string, string | number>>) => string
}>

export function useSentimentText(): SentimentTextRuntime {
  const language = useShellLanguage() as SentimentTextLanguage
  return useMemo<SentimentTextRuntime>(() => {
    const table = sentimentText[language]
    return Object.freeze({
      language,
      text: table,
      resolve: (key: string, params?: Readonly<Record<string, string | number>>) =>
        resolveSentimentText(language, key, params)
    })
  }, [language])
}
