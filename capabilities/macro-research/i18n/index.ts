import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { resolveMacroResearchText } from './tables'

export * from './tables'

/**
 * 能力包组件的文案入口（S7）：语言来自平台壳层（读者设置），不再由产品把解析函数注进来。
 * manifest 的 `texts.module` 指向这个文件（两语、键集相等由包内守卫钉住）。
 */
export type MacroResearchTextRuntime = Readonly<{
  language: AppLanguage
  resolve: (key: string, params?: Readonly<Record<string, string | number>>) => string
}>

export function useMacroResearchText(): MacroResearchTextRuntime {
  const language = useShellLanguage()
  return useMemo<MacroResearchTextRuntime>(() => Object.freeze({
    language,
    resolve: (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveMacroResearchText(language, key, params)
  }), [language])
}
