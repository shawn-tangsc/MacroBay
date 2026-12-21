import { createElement, useMemo } from 'react'

import { useFundsLedgerText, type FundsLedgerUiChrome } from '@capabilities/funds-ledger/ui'

import { toSignalAnalysisBadge } from '@capabilities/shared-contracts'
import {
  signalAnalysisBadgeSentence, signalAnalysisCopyLookup, useDerivativesText
} from '@capabilities/derivatives/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'
import { SignalReadIssue } from '@platform/ui/components/signal-read-issue'
import { SignalDetail } from '@platform/ui/components/signal-detail'
import { moduleSignalReadCopyBase } from '../../../shared/i18n/productText'
import { cardZodiacIdentityFor } from '@platform/ai/analysis-run/ui/cardZodiacIdentity'

/**
 * 资金卡片的产品侧槽位实现（生产页与集成测试共用）：
 * 卡头徽记与卡名、分析状态那句白话、信号详情/读失败两个平台共享组件（文案键归本产品解析）。
 */
export function useProductFundsLedgerChrome(): FundsLedgerUiChrome {
  const resolveText = useProductTextKey()
  const resolveFundsLedgerText = useFundsLedgerText()
  const { resolve: resolveDerivativesText } = useDerivativesText()
  /**
   * 三层表：产品表在前、资金包内表其次、衍生品包内表最后。
   * - 资金包的键（`capitalConditions.signalDetailGroup*` / `…Rule` / `…Window` / `…Cumulative` /
   *   `…Coverage` / `…TradingDay` / `…ObservedAt`、`signalDetailDialogTitle`）随卡搬进 `funds-ledger/i18n`；
   * - 衍生品的键（`signalAnalysis.*` / `triggerStatus.*` / `failureReasons.*`）住在 derivatives 包；
   * - 其余产品键仍走产品表。
   */
  const resolveAnyText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveText(key, params) || resolveFundsLedgerText(key, params) || resolveDerivativesText(key, params),
    [resolveText, resolveFundsLedgerText, resolveDerivativesText]
  )
  return useMemo<FundsLedgerUiChrome>(() => ({
    renderZodiacMark: () => createElement(IdentityBadge, { ...cardZodiacIdentityFor({ moduleId: 'capital' }, resolveText), glyphOnly: true }),
    renderZodiacName: () => createElement(IdentityBadgeName, cardZodiacIdentityFor({ moduleId: 'capital' }, resolveText)),
    signalAnalysisSentence: (view) =>
      signalAnalysisBadgeSentence(toSignalAnalysisBadge(view), signalAnalysisCopyLookup(resolveAnyText)),
    renderSignalDetail: (props) => createElement(SignalDetail, { ...props, resolveText: resolveAnyText }),
    renderSignalReadIssue: ({ failureCode }) =>
      createElement(SignalReadIssue, {
        messageKey: `${moduleSignalReadCopyBase}.${failureCode}`,
        ariaLabelKey: `${moduleSignalReadCopyBase}.ariaLabel`,
        resolveText: resolveAnyText
      })
  }), [resolveText, resolveAnyText])
}
