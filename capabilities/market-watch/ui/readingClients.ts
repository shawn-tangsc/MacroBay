import type {
  CrossAssetCommandResult,
  CrossAssetQueryInput,
  CrossAssetSnapshot
} from '../contracts/crossAssetObservationContracts'
import type { MacroMarketSnapshotQuery, MacroMarketSnapshotView } from '../contracts/macroMarketSnapshotContracts'
import type { MacroRatesSnapshotView } from '@capabilities/macro-research/browser'

/**
 * 行情读口的客户端**形状**（第⑥层）：组件/hook 只依赖这些结构，不 import 产品的 IPC 客户端文件；
 * 真正实现（productId 绑定的 `invoke`）由挂载处构造并注入。
 */
export type CrossAssetObservationQueryResult =
  | CrossAssetSnapshot
  | Readonly<{ state: 'unavailable'; cause?: 'query' | 'contract'; field?: string }>

export type CrossAssetObservationClient = Readonly<{
  acquire: () => Promise<CrossAssetCommandResult>
  renew: (leaseId: string) => Promise<CrossAssetCommandResult>
  release: (leaseId: string) => Promise<CrossAssetCommandResult>
  refresh: (leaseId: string) => Promise<CrossAssetCommandResult>
  query: (input: CrossAssetQueryInput) => Promise<CrossAssetObservationQueryResult>
  getSourceConfiguration: () => Promise<CrossAssetCommandResult>
  testInterface: () => Promise<CrossAssetCommandResult>
  cancelInterfaceTest: () => Promise<CrossAssetCommandResult>
}>

export type MacroMarketSnapshotClient = Readonly<{
  query: (input?: MacroMarketSnapshotQuery) => Promise<MacroMarketSnapshotView>
}>

export type MacroRatesSnapshotClient = Readonly<{
  query: () => Promise<MacroRatesSnapshotView>
}>
