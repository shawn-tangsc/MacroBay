import { crossAssetMethods } from '@capabilities/shared-contracts'
import { macroMarketSnapshotPublicPolicy } from './macroMarketSnapshotContracts'
import { dashboardFeedStatusPublicPolicy } from './dashboardFeedStatusContracts'

/**
 * market-watch 拥有的 10 条现网 IPC 方法（§4.1.19 ①）。
 *
 * `CapabilityManifest` 目前还没有 `ipc` 字段、生成器也没读它，所以这里先只放方法数据，
 * 待类型与生成器落地后再原样搬进 `capability.manifest.ts` 的 `ipc` 声明。
 * 方法名全部来自既有契约，不另抄字面量。
 */
export const marketWatchIpcMethods = Object.freeze({
  crossAsset: Object.freeze([
    crossAssetMethods.acquire,
    crossAssetMethods.renew,
    crossAssetMethods.release,
    crossAssetMethods.refresh,
    crossAssetMethods.getSourceConfiguration,
    crossAssetMethods.testInterface,
    crossAssetMethods.cancelInterfaceTest,
    crossAssetMethods.query
  ]),
  macroMarketSnapshot: macroMarketSnapshotPublicPolicy.method,
  dashboardFeedStatus: dashboardFeedStatusPublicPolicy.method
} as const)
