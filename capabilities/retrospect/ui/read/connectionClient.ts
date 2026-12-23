/**
 * 配置面读 client（技术设计 §9.2）：经平台 `invokeRegisteredMethod` 调 `retrospect.*`，
 * 能力包不写产品 id；只做形状转出，不重算业务值。
 */
import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type { ExchangeCatalogViewEntry } from '../../contracts/exchangeCatalog'
import type { EgressIpResult } from '../../contracts/egressIp'
import type { PortfolioSnapshotView } from '../../contracts/portfolioSnapshot'
import type { TradeDetailView, TradeListInput, TradeListView } from '../../contracts/tradeRead'
import type {
  ClearCredentialsInput,
  ConnectionTestView,
  RetrospectStateView,
  RevealCredentialInput,
  SaveConnectionInput,
  ServiceResult,
  SetConnectionEnabledInput,
  SetCredentialsInput,
  SetSyncPolicyInput,
  SetTradeSyncEnabledInput,
  TestConnectionInput
} from '../../contracts/connectionState'
import {
  RETROSPECT_CONFIG_METHODS,
  RETROSPECT_READ_METHODS
} from '../../contracts/methods'

export type RetrospectConnectionClient = Readonly<{
  getState: () => Promise<RetrospectStateView>
  getExchangeCatalog: () => Promise<readonly ExchangeCatalogViewEntry[]>
  getEgressIp: () => Promise<EgressIpResult>
  getPortfolioSnapshot: (input?: Readonly<{ connectionId?: string }>) => Promise<PortfolioSnapshotView>
  listTrades: (input?: TradeListInput) => Promise<TradeListView>
  getTradeDetail: (input: Readonly<{ tradeId: string }>) => Promise<TradeDetailView>
  saveConnection: (input: SaveConnectionInput) => Promise<ServiceResult<RetrospectStateView>>
  setCredentials: (input: SetCredentialsInput) => Promise<ServiceResult<RetrospectStateView>>
  revealCredential: (input: RevealCredentialInput) => Promise<ServiceResult<Readonly<{ value: string }>>>
  testConnection: (input: TestConnectionInput) => Promise<ServiceResult<ConnectionTestView>>
  setConnectionEnabled: (input: SetConnectionEnabledInput) => Promise<ServiceResult<RetrospectStateView>>
  setSyncPolicy: (input: SetSyncPolicyInput) => Promise<ServiceResult<RetrospectStateView>>
  setTradeSyncEnabled: (input: SetTradeSyncEnabledInput) => Promise<ServiceResult<RetrospectStateView>>
  refreshSnapshot: (input: Readonly<{ connectionId: string }>) => Promise<ServiceResult<RetrospectStateView>>
  resyncTrades: (input: Readonly<{ connectionId: string }>) => Promise<ServiceResult<RetrospectStateView>>
  clearCredentials: (input: ClearCredentialsInput) => Promise<ServiceResult<RetrospectStateView>>
}>

export const retrospectConnectionClient: RetrospectConnectionClient = Object.freeze({
  getState: async () => await invokeRegisteredMethod(RETROSPECT_READ_METHODS.getState) as RetrospectStateView,
  getExchangeCatalog: async () =>
    await invokeRegisteredMethod(RETROSPECT_READ_METHODS.getExchangeCatalog) as readonly ExchangeCatalogViewEntry[],
  getEgressIp: async () => await invokeRegisteredMethod(RETROSPECT_READ_METHODS.getEgressIp) as EgressIpResult,
  getPortfolioSnapshot: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_READ_METHODS.getPortfolioSnapshot, input ?? {}) as PortfolioSnapshotView,
  listTrades: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_READ_METHODS.listTrades, input ?? {}) as TradeListView,
  getTradeDetail: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_READ_METHODS.getTradeDetail, input) as TradeDetailView,
  saveConnection: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.saveConnection, input) as ServiceResult<RetrospectStateView>,
  setCredentials: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.setCredentials, input) as ServiceResult<RetrospectStateView>,
  revealCredential: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.revealCredential, input) as ServiceResult<Readonly<{ value: string }>>,
  testConnection: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.testConnection, input) as ServiceResult<ConnectionTestView>,
  setConnectionEnabled: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.setConnectionEnabled, input) as ServiceResult<RetrospectStateView>,
  setSyncPolicy: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.setSyncPolicy, input) as ServiceResult<RetrospectStateView>,
  setTradeSyncEnabled: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.setTradeSyncEnabled, input) as ServiceResult<RetrospectStateView>,
  refreshSnapshot: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.refreshSnapshot, input) as ServiceResult<RetrospectStateView>,
  resyncTrades: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.resyncTrades, input) as ServiceResult<RetrospectStateView>,
  clearCredentials: async (input) =>
    await invokeRegisteredMethod(RETROSPECT_CONFIG_METHODS.clearCredentials, input) as ServiceResult<RetrospectStateView>
})
