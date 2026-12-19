import { useMacroIndicatorFacts as usePackageMacroIndicatorFacts, type MacroIndicatorFactsReadResult } from '@capabilities/macro-research/ui'

import { macroIndicatorClient } from '../../shared/ipc/macroIndicatorClient'

/**
 * 产品接线壳（W3 第⑥层 `macro-research`）：hook 本体在包内，IPC 客户端留产品并在这里注入；
 * 消费方（CryptoIntelligenceDashboard）调用签名不变。
 */
export function useMacroIndicatorFacts(enabled: boolean, revision?: number): Readonly<{
  result?: MacroIndicatorFactsReadResult
  reload: () => void
}> {
  return usePackageMacroIndicatorFacts(macroIndicatorClient, enabled, revision)
}
