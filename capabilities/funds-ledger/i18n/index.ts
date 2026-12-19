import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import {
  fundsLedgerCapitalConditionsText,
  resolveFundsLedgerText,
  type FundsLedgerCardText,
  type FundsLedgerTextLanguage
} from './tables'

export * from './tables'

/**
 * 资金卡文案的包内入口（T1，与 derivatives / sentiment / market-watch 同一做法）：
 * 语言来自平台壳层（读者设置）。manifest 的 `texts.module` 指向本文件；两语键集由包内守卫钉住
 * （`a11yAmountYi/Wan` 与 `a11yAmountMillion` 是产品既有的语言专属计价单位，逐字保留）。
 */
export function useFundsLedgerTextKey(): (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string {
  const language = useShellLanguage()
  return useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveFundsLedgerText(language as FundsLedgerTextLanguage, key, params),
    [language]
  )
}

export function useFundsLedgerCardText(): FundsLedgerCardText {
  const language = useShellLanguage()
  return useMemo(
    () => fundsLedgerCapitalConditionsText(language as FundsLedgerTextLanguage),
    [language]
  )
}

export type { AppLanguage }
