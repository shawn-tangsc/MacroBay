/**
 * 产品旧路径转发壳（桌面残留清单 A5）：持仓 hook 本体在
 * `capabilities/derivatives/ui/read/useDashboardOpenInterest.ts`。
 * 产品的 `moduleSignalClient` 仍留 shared/ipc；这里在挂载处给它默认值，页面零改。
 */
import {
  useDashboardOpenInterest as usePackageDashboardOpenInterest
} from '@capabilities/derivatives/ui'

import { moduleSignalClient } from '../../shared/ipc/moduleSignalClient'

type DashboardOpenInterestInput = Omit<
  Parameters<typeof usePackageDashboardOpenInterest>[0],
  'signalClient'
> & {
  signalClient?: Parameters<typeof usePackageDashboardOpenInterest>[0]['signalClient']
}

export function useDashboardOpenInterest(input: DashboardOpenInterestInput) {
  return usePackageDashboardOpenInterest({
    ...input,
    signalClient: input.signalClient ?? moduleSignalClient
  })
}
