import { PRODUCT_IPC_UNAVAILABLE_CODE } from '@platform/desktop/ipc/productIpcRegistry'
import type {
  SafeCredentialProviderConnectionResult,
  SafeCredentialSaveResult,
  SafeCredentialTestResult,
  SafeIntelligenceSourceDetailView,
  SafeIntelligenceSourcesPageState,
  SaveIntelligenceSourceProfileInput
} from '../../../service/intelligence/schema/intelligenceSourcesContracts'
import type { IntelligenceSourceProfile } from '../../../service/intelligence/schema/intelligenceSource'
import type { AgentView, PanelView, SettingsView } from '../../../service/intelligence/application/sourceProjection'

const PRODUCT_ID = 'market-intelligence'

/**
 * 启用请求的结果：`saved` 带最新详情；`rejected` 带原因码（目前只有 `credential-required`）。
 * 拒绝是**结果**不是异常：调用方要按原因码决定怎么给读者看。
 */
export type SourceEnableResult =
  | Readonly<{ state: 'saved'; detail: SafeIntelligenceSourceDetailView }>
  | Readonly<{ state: 'rejected'; reasonCode: 'credential-required' }>

export type IntelligenceSourcesClientErrorCode =
  | 'bridge-missing'
  | 'request-failed'
  | 'invalid-response'
  /** 平台运行时不可用（启动中 / 启动失败 / 正在退出）：与「这次请求失败」是两件事，重试时机不同。 */
  | 'platform-unavailable'

export class IntelligenceSourcesClientError extends Error {
  constructor(
    readonly code: IntelligenceSourcesClientErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'IntelligenceSourcesClientError'
  }
}

function invoke<T>(method: string, payload?: unknown): Promise<T> {
  if (!window.platform?.products?.invoke) {
    // Return a rejected promise instead of throwing synchronously: every caller attaches
    // `.catch()` to this promise, and a synchronous throw bypasses those handlers.
    return Promise.reject(
      new IntelligenceSourcesClientError('bridge-missing', 'Product IPC bridge is unavailable.')
    )
  }

  return window.platform.products.invoke(PRODUCT_ID, method, payload).then((result) => {
    /**
     * 平台在「运行时不可用」时**resolve** 一个 `{ ok: false, error: { code: 'platform-unavailable' } }`
     * （`platform/desktop/main/productIpcInvoker.ts` 有意 resolve，不让 Electron 打未处理 rejection）。
     * 它是真值、却不是任何方法的返回值形状：当值用会把「读不到」当成「读到了」——
     * 白屏就是这么来的（`view.groups is not iterable`）。在唯一的传输口把它还原成失败，
     * 所有调用方共享同一套「读不到」语义，不必各写一条形状判断。
     */
    if (result !== null && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      const code = (result as { error?: { code?: unknown } }).error?.code
      throw new IntelligenceSourcesClientError(
        code === PRODUCT_IPC_UNAVAILABLE_CODE ? 'platform-unavailable' : 'invalid-response',
        `The product runtime answered ${typeof code === 'string' ? code : 'an error'} instead of a value.`
      )
    }
    return result as T
  }).catch((error: unknown) => {
    // 已经是本 client 的具名错误就原样抛，别把它二次包成 request-failed。
    if (error instanceof IntelligenceSourcesClientError) throw error
    throw new IntelligenceSourcesClientError(
      'request-failed',
      error instanceof Error ? error.message : 'Intelligence sources request failed.'
    )
  }) as Promise<T>
}

export const intelligenceSourcesClient = {
  listDefinitions() {
    return invoke<SafeIntelligenceSourcesPageState['definitions']>('intelligenceSources.listDefinitions')
  },
  listProfiles() {
    return invoke<IntelligenceSourceProfile[]>('intelligenceSources.listProfiles')
  },
  getSettingsView() {
    return invoke<SettingsView>('intelligenceSources.getSettingsView')
  },
  getAgentView(agentId: string) {
    return invoke<AgentView | undefined>('intelligenceSources.getAgentView', { agentId })
  },
  getPanelView(panelId: string) {
    return invoke<PanelView | undefined>('intelligenceSources.getPanelView', { panelId })
  },
  revealCredential(sourceId: string) {
    return invoke<{ apiKey: string | null }>('intelligenceSources.revealCredential', { sourceId })
  },
  setCalendarEnabled(sourceId: string, enabled: boolean) {
    return invoke<{ ok: boolean; failureCode?: string }>('intelligenceSources.setCalendarEnabled', { sourceId, enabled })
  },
  getPageState(sourceId?: string) {
    return invoke<SafeIntelligenceSourcesPageState>('intelligenceSources.getPageState', sourceId ? { sourceId } : {})
  },
  saveProfile(input: SaveIntelligenceSourceProfileInput) {
    return invoke<SafeIntelligenceSourceDetailView>('intelligenceSources.saveProfile', input)
  },
  setEnabled(sourceId: string, enabled: boolean) {
    return invoke<SourceEnableResult>('intelligenceSources.setEnabled', { sourceId, enabled })
  },
  testCredentials(input: { sourceId: string; credentialDraft?: string }) {
    return invoke<SafeCredentialTestResult | SafeCredentialSaveResult>('intelligenceSources.testCredentials', input)
  },
  runNow(sourceId: string) {
    return invoke<{ action: string }>('intelligenceSources.runNow', { sourceId })
  },
  replayWindow(input: { sourceId: string; from?: string; to?: string }) {
    return invoke<{ summary: string }>('intelligenceSources.replayWindow', input)
  },
  getHealth(sourceId: string) {
    return invoke<SafeIntelligenceSourceDetailView['health']>('intelligenceSources.getHealth', { sourceId })
  },
  testConnection(sourceId: string) {
    return invoke<{ ok: boolean; message: string; testedAt: string } | SafeCredentialProviderConnectionResult>('intelligenceSources.testConnection', { sourceId })
  },
}
