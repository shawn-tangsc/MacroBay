import { createContext, useContext, useMemo, type ReactNode } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { ModuleSignalReadFailureCode, SignalAnalysisStateView } from '@capabilities/shared-contracts'

import { resolveFundsLedgerText, type FundsLedgerTextLanguage } from '../i18n'

/**
 * 资金卡片的文案解析器与产品注入的界面部件。
 *
 * T1 后文案表已随包进 `../i18n`：缺 provider 时 `useFundsLedgerText` 用包内表（按读者语言），
 * 不再抛 `funds-ledger-text-provider-missing`；`FundsLedgerTextProvider` 仍保留为覆盖/产品注入
 * （产品挂载处仍可传真 `productText` 的解析器，行为与可见文案不变）。
 */
export type FundsLedgerTextResolver = (key: string, params?: Readonly<Record<string, string | number>>) => string

const TextContext = createContext<FundsLedgerTextResolver | undefined>(undefined)

export function FundsLedgerTextProvider({ resolveText, children }: Readonly<{
  /** 覆盖解析器；省略时使用包内 `../i18n` 的两语表。 */
  resolveText?: FundsLedgerTextResolver
  children: ReactNode
}>): ReactNode {
  return <TextContext.Provider value={resolveText}>{children}</TextContext.Provider>
}

export function useFundsLedgerText(): FundsLedgerTextResolver {
  const provided = useContext(TextContext)
  const language = useShellLanguage()
  return useMemo(
    () => provided ?? ((key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveFundsLedgerText(language as FundsLedgerTextLanguage, key, params)),
    [provided, language]
  )
}

/** 信号展开块（`SignalDetail` 的入参形状）：每行/每组由所属模块格式化好再交进来。 */
export type FundsLedgerSignalDetailProps = Readonly<{
  id: string
  titleKey: string
  rows?: readonly Readonly<{ labelKey: string; value: string }>[]
  groups?: readonly Readonly<{
    labelKey: string
    rows: readonly Readonly<{ labelKey: string; value: string }>[]
  }>[]
  noteKey?: string
}>

/**
 * 卡片里依赖产品件的地方一律走槽位（产品挂载处全部提供，缺一个都没有默认回落）：
 * - 卡头徽记与卡名（产品角色表 + 徽记图形）；
 * - 分析状态 → 读者那句白话（产品的徽章映射 + 原因码表）；
 * - 信号展开块与「读不到」标记（产品 `features/industry/shared` 的两个共享组件）。
 */
export type FundsLedgerUiChrome = Readonly<{
  renderZodiacMark: () => ReactNode
  renderZodiacName: () => ReactNode
  signalAnalysisSentence: (view: SignalAnalysisStateView | undefined) => string | undefined
  renderSignalDetail: (props: FundsLedgerSignalDetailProps) => ReactNode
  renderSignalReadIssue: (props: Readonly<{
    failureCode: ModuleSignalReadFailureCode
    resolveText: FundsLedgerTextResolver
  }>) => ReactNode
}>

const ChromeContext = createContext<FundsLedgerUiChrome | undefined>(undefined)

export function FundsLedgerUiChromeProvider({ chrome, children }: Readonly<{
  chrome: FundsLedgerUiChrome
  children: ReactNode
}>): ReactNode {
  return <ChromeContext.Provider value={chrome}>{children}</ChromeContext.Provider>
}

export function useFundsLedgerChrome(): FundsLedgerUiChrome {
  const chrome = useContext(ChromeContext)
  if (chrome === undefined) throw new Error('funds-ledger-ui-chrome-provider-missing')
  return chrome
}
