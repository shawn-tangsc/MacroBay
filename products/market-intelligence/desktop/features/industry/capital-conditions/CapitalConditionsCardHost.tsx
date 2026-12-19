import { createElement, type ReactNode } from 'react'

import {
  CapitalConditionsPanel,
  FundsLedgerTextProvider,
  FundsLedgerUiChromeProvider,
  useCapitalConditions,
  type CapitalConditionsPanelProps,
  type FundsLedgerCapitalConditionsClient
} from '@capabilities/funds-ledger/ui'

import { useProductOrSentimentTextKey } from '../../../shared/i18n/useProductOrSentimentTextKey'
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
 * 产品挂载处：资金卡的读数与文案/槽位装配都在这一处；能力包不持有产品文案表、IPC 客户端与槽位组件。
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
  const resolveText = useProductOrSentimentTextKey()
  const chrome = useProductFundsLedgerChrome()
  return createElement(FundsLedgerTextProvider, {
    resolveText,
    children: createElement(FundsLedgerUiChromeProvider, {
      chrome,
      children: createElement(CapitalConditionsPanel, { ...panelProps, state })
    })
  })
}
