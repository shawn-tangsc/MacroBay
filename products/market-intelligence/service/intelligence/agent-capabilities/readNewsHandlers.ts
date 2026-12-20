import {
  handleGetNewsMaterial as capabilityHandleGetNewsMaterial,
  handleGetNewsSentimentItem as capabilityHandleGetNewsSentimentItem,
  handleQueryNewsSentiment as capabilityHandleQueryNewsSentiment,
  setNewsMaterialItemResolver,
  setNewsMaterialsToolReader,
  setNewsSentimentQueryPort
} from '@capabilities/intelligence'
import type { NewsMaterialReadResult } from '@capabilities/intelligence'

import type { NewsMaterialInput, NewsSentimentInput, NewsSentimentItemInput, ReadHandlerDeps } from './readHandlerContracts'

/**
 * 旧产品路径的薄转发壳：handler 本体已迁 `capabilities/intelligence/tools/newsTools.ts`。
 * 这里只按旧签名把产品读口注入能力端口，供仍走旧路径的调用方与用例使用；
 * 生产登记走能力 manifest 的 A 通道。
 */
export async function handleQueryNewsSentiment(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  const query = deps.intelligenceModule.newsSentiment.query
  setNewsSentimentQueryPort(query === undefined ? undefined : () => query)
  try {
    return await capabilityHandleQueryNewsSentiment(input as NewsSentimentInput)
  } finally {
    setNewsSentimentQueryPort(undefined)
  }
}

export async function handleGetNewsSentimentItem(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  const query = deps.intelligenceModule.newsSentiment.query
  setNewsSentimentQueryPort(query === undefined ? undefined : () => query)
  try {
    return await capabilityHandleGetNewsSentimentItem(input as NewsSentimentItemInput)
  } finally {
    setNewsSentimentQueryPort(undefined)
  }
}

/** 没注入读口时的兜底：懒加载数据目录与读函数（不把 node:sqlite 拉进静态依赖链）。 */
let fallbackReader: ((itemId: string) => NewsMaterialReadResult) | undefined
async function defaultNewsMaterials(): Promise<((itemId: string) => NewsMaterialReadResult) | undefined> {
  if (fallbackReader !== undefined) return fallbackReader
  try {
    const [{ createNewsMaterialReadAccess }, { getIntelligenceProductDataDir }] = await Promise.all([
      import('@capabilities/intelligence'),
      import('../intelligenceModule')
    ])
    fallbackReader = createNewsMaterialReadAccess({ dataDir: getIntelligenceProductDataDir })
    return fallbackReader
  } catch {
    return undefined
  }
}

export async function handleGetNewsMaterial(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  setNewsMaterialsToolReader(async (itemId) => {
    const reader = deps.newsMaterials ?? await defaultNewsMaterials()
    return reader === undefined ? { kind: 'unreadable', reason: '读口未接线' } : reader(itemId)
  })
  setNewsMaterialItemResolver(({ title, publishedAt }) => {
    const store = deps.intelligenceModule.newsSentiment.store
    if (store === undefined) return { reason: '新闻库未接线' }
    try {
      const itemId = store.findItemIdByTitle({ title, publishedAt })
      return itemId === undefined ? {} : { itemId }
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error) }
    }
  })
  try {
    return await capabilityHandleGetNewsMaterial(input as NewsMaterialInput)
  } finally {
    setNewsMaterialsToolReader(undefined)
    setNewsMaterialItemResolver(undefined)
  }
}
