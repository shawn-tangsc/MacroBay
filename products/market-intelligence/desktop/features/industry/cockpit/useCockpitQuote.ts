/**
 * 产品旧路径转发壳（桌面残留清单）：驾驶舱现价 hook 已迁入
 * `capabilities/derivatives/ui/cockpit/useCockpitQuote.ts`；到期随旧路径清理批删除。
 *
 * 旧壳调用方没传 `client` 时仍由产品侧 `createCrossAssetObservationClient()` 兜底，
 * 不把「没传」变成静默返回 `undefined`；生产页显式传入的客户端原样透传。
 */
import { createCrossAssetObservationClient } from '../../../shared/ipc/crossAssetObservationClient'
import { useCockpitQuote as useCapabilityCockpitQuote } from '@capabilities/derivatives/ui'

const defaultClient = createCrossAssetObservationClient()

export function useCockpitQuote(input: Parameters<typeof useCapabilityCockpitQuote>[0]): ReturnType<typeof useCapabilityCockpitQuote> {
  return useCapabilityCockpitQuote(input.client === undefined ? { ...input, client: defaultClient } : input)
}
