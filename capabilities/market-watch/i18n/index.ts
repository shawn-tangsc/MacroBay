import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import {
  resolveMarketWatchText,
  type MarketWatchCrossAssetText,
  type MarketWatchDivergenceText,
  type MarketWatchTextLanguage
} from './tables'

export * from './tables'

/**
 * 能力包组件的文案入口（第⑥层）：语言来自平台壳层（读者设置），不再由产品注入解析函数。
 * manifest 的 `texts.module` 指向这个文件（两语、键集相等由包内守卫钉住）。
 */
export type MarketWatchTextRuntime = Readonly<{
  language: AppLanguage
  resolve: (key: string, params?: Readonly<Record<string, string | number>>) => string
}>

export function useMarketWatchText(): MarketWatchTextRuntime {
  const language = useShellLanguage()
  return useMemo<MarketWatchTextRuntime>(() => Object.freeze({
    language,
    resolve: (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveMarketWatchText(language as MarketWatchTextLanguage, key, params)
  }), [language])
}

/** 与原产品 `useProductTextKey()` 同形：点分键 → 句子（未知键空串）。 */
export function useMarketWatchTextKey(): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  const { resolve } = useMarketWatchText()
  return resolve
}

export type { MarketWatchCrossAssetText, MarketWatchDivergenceText, MarketWatchTextLanguage }
