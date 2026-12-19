import { createElement, type ReactNode } from 'react'

import { FundsLedgerUiChromeProvider } from '@capabilities/funds-ledger/ui'

import { useProductFundsLedgerChrome } from './useProductFundsLedgerChrome'

/**
 * 集成测试用的产品侧槽位提供者：与生产挂载处同一份实现（`useProductFundsLedgerChrome`）。
 * 文案表已随包（缺 provider 用包内表），这里只提供产品专有槽位。
 */
export function ProductFundsLedgerUiProvider({ children }: Readonly<{ children: ReactNode }>): ReactNode {
  const chrome = useProductFundsLedgerChrome()
  return createElement(FundsLedgerUiChromeProvider, { chrome, children })
}
