import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import {
  derivativesText,
  resolveDerivativesText,
  type DerivativesTextLanguage,
  type DerivativesTextTables
} from './tables'

export * from './tables'

/**
 * 能力包组件的文案入口（2026-12-19，T1）：
 * - `text`：当前语言的界面文案表（`cockpit` / `cockpitDrawer` / `positioning` / `signalAnalysis`）；
 * - `resolve`：任意包内键 → 句子（`cockpit.*`、`signalAnalysis.stoppedReasons.*`、
 *   `triggerStatus.reasons.*`、`failureReasons.*`），查不到返回空串，由调用点落到自己的兜底。
 *
 * 语言来自平台壳层（读者设置），不再由产品把解析函数注进来。manifest 的
 * `texts.module` 指向这个文件（两语、键集相等由包内守卫钉住）。
 */
export type DerivativesTextRuntime = Readonly<{
  language: AppLanguage
  text: DerivativesTextTables
  resolve: (key: string, params?: Readonly<Record<string, string | number>>) => string
}>

export function useDerivativesText(): DerivativesTextRuntime {
  const language = useShellLanguage()
  return useMemo<DerivativesTextRuntime>(() => {
    const table = derivativesText[language as DerivativesTextLanguage]
    return Object.freeze({
      language,
      text: table,
      resolve: (key: string, params?: Readonly<Record<string, string | number>>) =>
        resolveDerivativesText(language as DerivativesTextLanguage, key, params)
    })
  }, [language])
}
