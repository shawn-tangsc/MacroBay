import { createElement, type ReactNode } from 'react'

import { FundsLedgerTextProvider, FundsLedgerUiChromeProvider } from '@capabilities/funds-ledger/ui'

import { useProductOrSentimentTextKey } from '../../../shared/i18n/useProductOrSentimentTextKey'
import { useProductFundsLedgerChrome } from './useProductFundsLedgerChrome'

/** 集成测试用的产品侧槽位提供者：与生产挂载处同一份实现（`useProductFundsLedgerChrome`）。 */
export function ProductFundsLedgerUiProvider({ children }: Readonly<{ children: ReactNode }>): ReactNode {
  const resolveText = useProductOrSentimentTextKey()
  const chrome = useProductFundsLedgerChrome()
  return createElement(FundsLedgerTextProvider, {
    resolveText,
    children: createElement(FundsLedgerUiChromeProvider, { chrome, children })
  })
}
