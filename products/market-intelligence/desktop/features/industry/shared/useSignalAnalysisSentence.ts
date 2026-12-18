import type { SignalAnalysisBadge } from '@capabilities/shared-contracts'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { signalAnalysisBadgeSentence, signalAnalysisCopyLookup } from './signalAnalysisSentence'

/**
 * 把状态投影成读者那句白话。
 *
 * 三域四张原因表在 `signalAnalysisCopyLookup` 里**分开查、按顺序查**（`decision-ledger` 先牌子常量表、
 * 再账本判定原因表）；未知码统一落「原因没记录」。码本身永不上屏——写错一个码，读者也该看到一句人话。
 */
export function useSignalAnalysisSentence(badge: SignalAnalysisBadge | undefined): string | undefined {
  const resolveText = useProductTextKey()
  if (!badge) return undefined
  return signalAnalysisBadgeSentence(badge, signalAnalysisCopyLookup(resolveText))
}
