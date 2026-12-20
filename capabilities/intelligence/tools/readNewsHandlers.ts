import {
  handleGetNewsMaterial as capabilityHandleGetNewsMaterial,
  handleGetNewsSentimentItem as capabilityHandleGetNewsSentimentItem,
  handleQueryNewsSentiment as capabilityHandleQueryNewsSentiment,
  setNewsMaterialItemResolver,
  setNewsMaterialsToolReader,
  setNewsSentimentQueryPort,
  type NewsSentimentQueryPort
} from './newsTools'
import type { NewsMaterialReadResult } from '../store/newsMaterialReadAccess'

/**
 * 新闻读工具的能力侧依赖装配：只接收结构化窄口，不 import 产品。
 *
 * 产品旧路径 `agent-capabilities/readNewsHandlers.ts` 与未来的 Agent 框架都只是把
 * 自己的读口/数据目录交进来；handler 本体与全局端口注入仍只在 `newsTools.ts` 一处。
 */
export type NewsReadHandlerDeps = Readonly<{
  intelligenceModule: Readonly<{
    newsSentiment: Readonly<{
      query?: NewsSentimentQueryPort
      store?: Readonly<{
        findItemIdByTitle: (input: Readonly<{ title: string; publishedAt: string }>) => string | undefined
      }>
    }>
  }>
  /** 新闻素材读口：现取现用，不缓存 store 本身。 */
  newsMaterials?: (itemId: string) => NewsMaterialReadResult
  /** 没注入 `newsMaterials` 时的懒加载兜底所需的数据目录；能力包不知道产品数据目录，由装配注入。 */
  newsMaterialsDataDir?: () => string
}>

export async function handleQueryNewsSentimentWithDeps(input: unknown, deps: NewsReadHandlerDeps): Promise<unknown> {
  const query = deps.intelligenceModule.newsSentiment.query
  setNewsSentimentQueryPort(query === undefined ? undefined : () => query)
  try {
    return await capabilityHandleQueryNewsSentiment(input)
  } finally {
    setNewsSentimentQueryPort(undefined)
  }
}

export async function handleGetNewsSentimentItemWithDeps(input: unknown, deps: NewsReadHandlerDeps): Promise<unknown> {
  const query = deps.intelligenceModule.newsSentiment.query
  setNewsSentimentQueryPort(query === undefined ? undefined : () => query)
  try {
    return await capabilityHandleGetNewsSentimentItem(input)
  } finally {
    setNewsSentimentQueryPort(undefined)
  }
}

/** 没注入读口时的兜底：懒加载数据目录与读函数（不把 node:sqlite 拉进静态依赖链）。 */
let fallbackReader: ((itemId: string) => NewsMaterialReadResult) | undefined
async function defaultNewsMaterials(dataDir: (() => string) | undefined): Promise<((itemId: string) => NewsMaterialReadResult) | undefined> {
  if (dataDir === undefined) return undefined
  if (fallbackReader !== undefined) return fallbackReader
  try {
    const { createNewsMaterialReadAccess } = await import('../store/newsMaterialReadAccess')
    fallbackReader = createNewsMaterialReadAccess({ dataDir })
    return fallbackReader
  } catch {
    return undefined
  }
}

export async function handleGetNewsMaterialWithDeps(input: unknown, deps: NewsReadHandlerDeps): Promise<unknown> {
  setNewsMaterialsToolReader(async (itemId) => {
    const reader = deps.newsMaterials ?? await defaultNewsMaterials(deps.newsMaterialsDataDir)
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
    return await capabilityHandleGetNewsMaterial(input)
  } finally {
    setNewsMaterialsToolReader(undefined)
    setNewsMaterialItemResolver(undefined)
  }
}
