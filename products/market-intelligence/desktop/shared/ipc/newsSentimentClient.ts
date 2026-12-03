import { newsSentimentStorageReasonOfMessage, type NewsSentimentStorageReason } from '../../../contracts/newsSentimentStorage'
import type {
  NewsSentimentQuery,
  NewsSentimentSettings,
  NewsSentimentSettingsView
} from '../../../service/intelligence/schema/newsSentiment'
import type {
  NewsSentimentItemDetail,
  NewsSentimentView
} from '../../../service/intelligence/news-sentiment/newsSentimentQuery'

const PRODUCT_ID = 'market-intelligence'

export class NewsSentimentClientError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NewsSentimentClientError'
  }
}

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

function platformInvoke(method: string, payload?: unknown): Promise<unknown> {
  const products = window.platform?.products
  if (!products?.invoke) {
    return Promise.reject(new NewsSentimentClientError('Product IPC bridge is unavailable.'))
  }
  return products.invoke(PRODUCT_ID, method, payload)
}

/**
 * 读不到时**为什么**（用户 2026-12-03「每次刚启动都是读取失败」）。
 *
 * 放在渲染层这一侧：三种原因读者要做的事不同，界面按它分三种说法，别合成一句「暂时不可用」。
 * 服务侧视图一个字不加（那个文件正贴 500 行门禁），原因只在读不到的返回里出现。
 */
export type NewsSentimentUnavailableView = NewsSentimentView & { unavailableReason?: NewsSentimentStorageReason }

export type NewsSentimentClient = Readonly<{
  query: (input: NewsSentimentQuery) => Promise<NewsSentimentUnavailableView>
  getItem: (input: { itemId: string; asOf: string }) => Promise<NewsSentimentItemDetail | undefined>
  getSettings: () => Promise<NewsSentimentSettingsView>
  saveSettings: (patch: Partial<NewsSentimentSettings>) => Promise<NewsSentimentSettingsView>
  rescore: () => Promise<{ queued: boolean }>
  rebuild: () => Promise<{ queued: boolean; quarantinedCopy?: string }>
  translateBody: (itemId: string, force?: boolean) => Promise<{ state: 'translated' | 'off' | 'unavailable' | 'failed'; body?: string; title?: string; errorCode?: string }>
}>

export function createNewsSentimentClient(invoke: Invoke = platformInvoke): NewsSentimentClient {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return (await invoke(method, payload)) as T
    } catch (error) {
      if (error instanceof NewsSentimentClientError) throw error
      throw new NewsSentimentClientError(error instanceof Error ? error.message : 'News sentiment request failed.')
    }
  }

  return {
    /**
     * 读不到时**带上原因**（用户 2026-12-03「每次刚启动都读取失败」）：主进程把
     * `news-sentiment-storage-<reason>` 抛出来，这里按包含匹配认（IPC 会包一层）。
     * 不再把失败吞成 `undefined`——那让界面只剩一句通用文案，版本比当前新那类重试永远好不了。
     */
    query: async (input) => {
      try {
        return await call<NewsSentimentUnavailableView>('intelligence.getNewsSentiment', input)
      } catch (error) {
        return {
          state: 'unavailable' as const,
          asOf: input.asOf,
          generatedAt: new Date().toISOString(),
          window: input.window,
          items: [],
          caveats: [],
          unavailableReason: newsSentimentStorageReasonOfMessage(error instanceof Error ? error.message : String(error))
        }
      }
    },
    getItem: (input) => call<NewsSentimentItemDetail | undefined>('intelligence.getNewsSentimentItem', input),
    getSettings: () => call<NewsSentimentSettingsView>('intelligence.getNewsSentimentSettings'),
    saveSettings: (patch) => call<NewsSentimentSettingsView>('intelligence.saveNewsSentimentSettings', patch),
    rescore: () => call<{ queued: boolean }>('intelligence.rescoreNewsSentiment'),
    rebuild: () => call<{ queued: boolean; quarantinedCopy?: string }>('intelligence.rebuildNewsSentiment'),
    translateBody: (itemId, force) => call<{ state: 'translated' | 'off' | 'unavailable' | 'failed'; body?: string; title?: string; errorCode?: string }>('intelligence.translateNewsSentimentBody', { itemId, force })
  }
}

export const newsSentimentClient = createNewsSentimentClient()
