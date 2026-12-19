import { createElement, useMemo } from 'react'

import type { FundsLedgerUiChrome } from '@capabilities/funds-ledger/ui'

import { toSignalAnalysisBadge } from '@capabilities/shared-contracts'
import {
  signalAnalysisBadgeSentence, signalAnalysisCopyLookup, useDerivativesText
} from '@capabilities/derivatives/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'
import { SignalDetail } from '@platform/ui/components/signal-detail'
import { cardZodiacIdentityFor } from '../../../pages/intelligence/cardZodiacIdentity'
import { SignalReadIssue } from '../shared/SignalReadIssue'

/**
 * 资金卡片的产品侧槽位实现（生产页与集成测试共用）：
 * 卡头徽记与卡名、分析状态那句白话、信号详情/读失败两个产品共享组件。
 */
export function useProductFundsLedgerChrome(): FundsLedgerUiChrome {
  const resolveText = useProductTextKey()
  const { resolve: resolveDerivativesText } = useDerivativesText()
  /**
   * 产品表在前、衍生品包内表回落：T1 后分析句的键（`signalAnalysis.*` / `triggerStatus.*` /
   * `failureReasons.*`）住在能力包码表，产品的 `useProductTextKey` 对它们命中 0、返回空串。
   * 资金卡的分析句与信号详情里的「分析到哪一步」行都要能从包内表读出来；其余键仍走产品表。
   */
  const resolveAnyText = useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) =>
      resolveText(key, params) || resolveDerivativesText(key, params),
    [resolveText, resolveDerivativesText]
  )
  return useMemo<FundsLedgerUiChrome>(() => ({
    renderZodiacMark: () => createElement(IdentityBadge, { ...cardZodiacIdentityFor({ moduleId: 'capital' }, resolveText), glyphOnly: true }),
    renderZodiacName: () => createElement(IdentityBadgeName, cardZodiacIdentityFor({ moduleId: 'capital' }, resolveText)),
    signalAnalysisSentence: (view) =>
      signalAnalysisBadgeSentence(toSignalAnalysisBadge(view), signalAnalysisCopyLookup(resolveAnyText)),
    renderSignalDetail: (props) => createElement(SignalDetail, { ...props, resolveText: resolveAnyText }),
    renderSignalReadIssue: ({ failureCode, resolveText: resolve }) =>
      createElement(SignalReadIssue, { failureCode, resolveText: resolve })
  }), [resolveText, resolveAnyText])
}
