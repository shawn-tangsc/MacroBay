import { createElement, useMemo } from 'react'

import type { FundsLedgerUiChrome } from '@capabilities/funds-ledger/ui'

import { toSignalAnalysisBadge } from '../../../../contracts/signalAnalysisBadge'
import { signalAnalysisBadgeSentence, signalAnalysisCopyLookup } from '@capabilities/derivatives/ui'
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
  return useMemo<FundsLedgerUiChrome>(() => ({
    renderZodiacMark: () => createElement(IdentityBadge, { ...cardZodiacIdentityFor({ moduleId: 'capital' }, resolveText), glyphOnly: true }),
    renderZodiacName: () => createElement(IdentityBadgeName, cardZodiacIdentityFor({ moduleId: 'capital' }, resolveText)),
    signalAnalysisSentence: (view) =>
      signalAnalysisBadgeSentence(toSignalAnalysisBadge(view), signalAnalysisCopyLookup(resolveText)),
    renderSignalDetail: (props) => createElement(SignalDetail, { ...props, resolveText }),
    renderSignalReadIssue: ({ failureCode, resolveText: resolve }) =>
      createElement(SignalReadIssue, { failureCode, resolveText: resolve })
  }), [resolveText])
}
