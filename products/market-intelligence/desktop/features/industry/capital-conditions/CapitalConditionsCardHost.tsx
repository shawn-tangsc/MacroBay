import { createElement, type ReactNode } from 'react'

import {
  CapitalConditionsPanel,
  FundsLedgerUiChromeProvider,
  useCapitalConditions,
  type CapitalConditionsPanelProps,
  type FundsLedgerCapitalConditionsClient
} from '@capabilities/funds-ledger/ui'

import { moduleSignalClient } from '../../../shared/ipc/moduleSignalClient'
import { useProductFundsLedgerChrome } from './useProductFundsLedgerChrome'

export type CapitalConditionsCardHostProps = Readonly<Omit<CapitalConditionsPanelProps, 'state'> & {
  client?: Pick<FundsLedgerCapitalConditionsClient, 'querySnapshot'>
  now: () => Date
  reloadKey: number
  revision: number
  disabled: boolean
}>

/**
 * 产品挂载处：资金卡的读数与产品专有槽位装配都在这一处；文案表已随包（`../i18n`），
 * 缺 provider 时由包内默认表按读者语言解析，产品不再注入 capital 文案。
 */
export function CapitalConditionsCardHost(props: CapitalConditionsCardHostProps): ReactNode {
  const { client, now, reloadKey, revision, disabled, ...panelProps } = props
  const state = useCapitalConditions({
    client,
    signalClient: moduleSignalClient,
    now,
    reloadKey,
    revision,
    disabled
  })
  const chrome = useProductFundsLedgerChrome()
  return createElement(FundsLedgerUiChromeProvider, {
    chrome,
    children: createElement(CapitalConditionsPanel, { ...panelProps, state })
  })
}
