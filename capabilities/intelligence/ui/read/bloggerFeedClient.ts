import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'
import type { BloggerFeedQuery, BloggerFeedView } from '../../contracts/bloggerPosts'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

function isFeedView(value: unknown): value is BloggerFeedView {
  if (typeof value !== 'object' || value === null) return false
  const view = value as Record<string, unknown>
  return (view.state === 'available' || view.state === 'empty' || view.state === 'unavailable')
    && typeof view.asOf === 'string'
    && typeof view.generatedAt === 'string'
}

/**
 * 博主帖只读客户端（申猴·情报黑市用）。走 `intelligence.getBloggerFeed`；
 * 读失败/桥断原样抛给调用方落「读不到」，不把失败改写成 empty。
 */
export type BloggerFeedClient = Readonly<{
  getFeed: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
}>

export function createBloggerFeedClient(invoke: Invoke = invokeRegisteredMethod): BloggerFeedClient {
  return {
    getFeed: async (query = {}) => {
      const result = await invoke(INTELLIGENCE_IPC_CHANNELS.getBloggerFeed, query)
      if (!isFeedView(result)) throw new Error('Blogger feed response is malformed.')
      return result
    }
  }
}

export const bloggerFeedClient = createBloggerFeedClient()
