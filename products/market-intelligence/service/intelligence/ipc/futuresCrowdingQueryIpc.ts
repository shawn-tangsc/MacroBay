import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import {
  registerFuturesCrowdingQueryIpc as registerCapabilityFuturesCrowdingQueryIpc,
  type FuturesCrowdingHandlerFailure
} from '@capabilities/derivatives'

/**
 * 产品旧路径薄包装（B1）：合约拥挤度 IPC handler 已迁入
 * `capabilities/derivatives/ipc/futuresCrowdingQueryIpc.ts`；这里只绑定本产品 id 并保持原函数签名，
 * 到期随旧路径清理批删除。
 */
export type { FuturesCrowdingHandlerFailure }

const PRODUCT_ID = 'market-intelligence'

export function registerFuturesCrowdingQueryIpc(
  register: ProductIpcRegistrar,
  publicQueryService: () => Pick<MarketIntelligencePublicQueryService,
    'queryLongShortRatio' | 'queryLiquidationMapReference' | 'queryFootprintDensity'>,
  /** 失败只记原因码与端点，不记入参、不记凭据。 */
  onFailure?: (failure: FuturesCrowdingHandlerFailure) => void
): void {
  registerCapabilityFuturesCrowdingQueryIpc(PRODUCT_ID, register, publicQueryService, onFailure)
}
