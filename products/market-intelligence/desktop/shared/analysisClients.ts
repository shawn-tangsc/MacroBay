import { createMarketAnalysisTimelineClient } from '@platform/ai/analysis-run/read/marketAnalysisTimelineClient'
import { createModuleSignalClient } from '@platform/ai/analysis-run/read/moduleSignalClient'
import { configureAnalysisRunInFlightClient } from '@platform/ai/analysis-run/ui/analysisRunInFlight'

import { analysisWorkspacePolicy } from '../../contracts/analysisWorkspaceContracts'

/**
 * 产品侧的唯一产品 id 注入点：平台客户端不写死产品，由这里按产品 manifest/策略给的 id 实例化。
 */
export const marketAnalysisTimelineClient = createMarketAnalysisTimelineClient(analysisWorkspacePolicy.productId)
export const moduleSignalClient = createModuleSignalClient(analysisWorkspacePolicy.productId)
configureAnalysisRunInFlightClient(marketAnalysisTimelineClient)
