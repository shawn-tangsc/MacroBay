import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { IntelligenceSourcesService } from '../application/intelligenceSourcesService'
import { DATA_SOURCES_IPC_METHODS } from '../contracts/ipcMethods'

/**
 * 情报源设置 IPC 的能力侧实现（从产品 `ipc/registerIntelligenceSourcesIpc.ts` 迁入）。
 * 产品 id 由装配端口传入；服务从端口注入，能力不 import 产品模块。写档后对账回调
 * （源开关 → 调度）由装配注入，失败只 warn，不让保存失败。
 */
export type IntelligenceSourcesIpcService = Pick<
  IntelligenceSourcesService,
  | 'listDefinitions'
  | 'listProfiles'
  | 'getPageState'
  | 'saveProfile'
  | 'setEnabled'
  | 'testCredentials'
  | 'runNow'
  | 'replayWindow'
  | 'getHealth'
  | 'getSettingsView'
  | 'revealCredential'
  | 'setCalendarEnabled'
  | 'getAgentView'
  | 'getPanelView'
  | 'testConnection'
>

export type IntelligenceSourcesIpcHooks = Readonly<{
  onProfilesChanged?: () => void | Promise<void>
}>

export function registerIntelligenceSourcesIpc(
  productId: string,
  register: ProductIpcRegistrar,
  service: IntelligenceSourcesIpcService,
  hooks?: IntelligenceSourcesIpcHooks
): void {
  /** 写档之后跑一次对账；失败只记日志。 */
  const afterWrite = async <T>(result: T): Promise<T> => {
    try {
      await hooks?.onProfilesChanged?.()
    } catch (error) {
      console.warn(`[data-sources] 保存后对账调度失败（已忽略）：${error instanceof Error ? error.message : String(error)}`)
    }
    return result
  }
  const methods = DATA_SOURCES_IPC_METHODS

  register(productId, methods.listDefinitions, async () => service.listDefinitions())
  register(productId, methods.listProfiles, async () => service.listProfiles())
  register(productId, methods.getSettingsView, async () => service.getSettingsView())
  register(productId, methods.revealCredential, async (payload) =>
    service.revealCredential((payload ?? {}) as { sourceId: string }))
  register(productId, methods.setCalendarEnabled, async (payload) =>
    service.setCalendarEnabled((payload ?? {}) as { sourceId: string; enabled: boolean }).then(afterWrite))
  register(productId, methods.getAgentView, async (payload) =>
    service.getAgentView((payload ?? {}) as { agentId: string }))
  register(productId, methods.getPanelView, async (payload) =>
    service.getPanelView((payload ?? {}) as { panelId: string }))
  register(productId, methods.getPageState, async (payload) =>
    service.getPageState((payload ?? {}) as { sourceId?: string }))
  register(productId, methods.saveProfile, async (payload) =>
    service.saveProfile((payload ?? {}) as Parameters<typeof service.saveProfile>[0]).then(afterWrite))
  register(productId, methods.setEnabled, async (payload) =>
    service.setEnabled((payload ?? {}) as { sourceId: string; enabled: boolean }).then(afterWrite))
  register(productId, methods.testCredentials, async (payload) =>
    service.testCredentials((payload ?? {}) as { sourceId: string; credentialDraft?: string }))
  register(productId, methods.runNow, async (payload) =>
    service.runNow((payload ?? {}) as { sourceId: string }))
  register(productId, methods.replayWindow, async (payload) =>
    service.replayWindow((payload ?? {}) as { sourceId: string; from?: string; to?: string }))
  register(productId, methods.getHealth, async (payload) =>
    service.getHealth((payload ?? {}) as { sourceId: string }))
  register(productId, methods.testConnection, async (payload) =>
    service.testConnection((payload ?? {}) as { sourceId: string }))
}
