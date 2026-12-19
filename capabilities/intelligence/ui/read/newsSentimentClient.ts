import { invokeRegisteredMethod, ProductServiceBridgeUnavailableError } from '@platform/desktop/ipc/invokeRegisteredMethod'
import { NEWS_SENTIMENT_IPC_METHODS } from '../../contracts/newsIpcMethods'
import { newsSentimentStorageReasonOfMessage } from '../../contracts/newsSentimentStorage'
import type {
  NewsSentimentItemDetail,
  NewsSentimentUnavailableView
} from '../../contracts/newsSentimentUiContracts'
import type { NewsSentimentPatrolView } from '../../news-sentiment/newsSentimentPatrolView'
import type {
  NewsSentimentQuery,
  NewsSentimentSettings,
  NewsSentimentSettingsView
} from '../../schema/newsSentiment'

export class NewsSentimentClientError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NewsSentimentClientError'
  }
}

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

function platformInvoke(method: string, payload?: unknown): Promise<unknown> {
  return invokeRegisteredMethod(method, payload).catch(error => {
    if (error instanceof ProductServiceBridgeUnavailableError) {
      throw new NewsSentimentClientError('Product IPC bridge is unavailable.')
    }
    throw error
  })
}

/**
 * 读不到时**为什么**（用户 2026-12-03「每次刚启动都是读取失败」）。
 *
 * 放在渲染层这一侧：三种原因读者要做的事不同，界面按它分三种说法，别合成一句「暂时不可用」。
 * 服务侧视图一个字不加（那个文件正贴 500 行门禁），原因只在读不到的返回里出现。
 */
export type {
  NewsSentimentUnavailableView,
}

export type NewsSentimentClient = Readonly<{
  query: (input: NewsSentimentQuery) => Promise<NewsSentimentUnavailableView>
  getItem: (input: { itemId: string; asOf: string }) => Promise<NewsSentimentItemDetail | undefined>
  /** 热点巡榜/每日综述（只读）：IPC 只加这一个方法，既有方法形状不动。 */
  getPatrol: () => Promise<NewsSentimentPatrolView>
  getSettings: () => Promise<NewsSentimentSettingsView>
  saveSettings: (patch: Partial<NewsSentimentSettings>) => Promise<NewsSentimentSettingsView>
  rescore: () => Promise<{ queued: boolean }>
  rebuild: () => Promise<{ queued: boolean; quarantinedCopy?: string }>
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
        return await call<NewsSentimentUnavailableView>(NEWS_SENTIMENT_IPC_METHODS.getNewsSentiment, input)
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
    getItem: (input) => call<NewsSentimentItemDetail | undefined>(NEWS_SENTIMENT_IPC_METHODS.getNewsSentimentItem, input),
    getPatrol: () => call<NewsSentimentPatrolView>(NEWS_SENTIMENT_IPC_METHODS.getNewsSentimentPatrol),
    getSettings: () => call<NewsSentimentSettingsView>(NEWS_SENTIMENT_IPC_METHODS.getNewsSentimentSettings),
    saveSettings: (patch) => call<NewsSentimentSettingsView>(NEWS_SENTIMENT_IPC_METHODS.saveNewsSentimentSettings, patch),
    rescore: () => call<{ queued: boolean }>(NEWS_SENTIMENT_IPC_METHODS.rescoreNewsSentiment),
    rebuild: () => call<{ queued: boolean; quarantinedCopy?: string }>(NEWS_SENTIMENT_IPC_METHODS.rebuildNewsSentiment)
  }
}

export const newsSentimentClient = createNewsSentimentClient()
