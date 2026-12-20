import {
  handleGetNewsMaterialWithDeps,
  handleGetNewsSentimentItemWithDeps,
  handleQueryNewsSentimentWithDeps
} from '@capabilities/intelligence'
import { getIntelligenceProductDataDir } from '../intelligenceModule'
import type { ReadHandlerDeps } from './readHandlerContracts'

/**
 * 产品旧路径薄适配（§4.1.10）：handler 本体与依赖装配已迁
 * `capabilities/intelligence/tools/readNewsHandlers.ts`；这里只交产品读口与产品数据目录。
 * 生产登记走能力 manifest 的 A 通道，由 Agent 框架收口旧路径。
 */
export async function handleQueryNewsSentiment(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleQueryNewsSentimentWithDeps(input, deps)
}

export async function handleGetNewsSentimentItem(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetNewsSentimentItemWithDeps(input, deps)
}

export async function handleGetNewsMaterial(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetNewsMaterialWithDeps(input, {
    ...deps,
    newsMaterialsDataDir: getIntelligenceProductDataDir
  })
}
