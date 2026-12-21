import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import { configureBriefingReadPorts } from '../public-query/briefingReadPorts'

/**
 * briefing 的 `runtime.configure` 收到的统一平台端口（§4.1.20.6，`CapabilityRuntimePorts`），
 * 按本包用到的字段收窄；平台端口对象可以直接传进来。平台能力走 `ports.*`
 * （`jobRuntime` / `ipc.register` / `notifications.submit` / `getAppLanguage` / `getTimeZone` /
 * `onSettingsCommitted` / `now` / `log` / `dataDir`），别的能力的读数一律走
 * `ports.readPorts.get(...)`；本接口不收任何产品定制的 `ipc` / `jobs` 对象或服务实例。
 */
export type BriefingRuntimePorts = Pick<
  CapabilityRuntimePorts,
  | 'productId'
  | 'dataDir'
  | 'now'
  | 'log'
  | 'jobRuntime'
  | 'ipc'
  | 'notifications'
  | 'getAppLanguage'
  | 'getTimeZone'
  | 'onSettingsCommitted'
  | 'readPorts'
>

let configuredRuntime: BriefingRuntimePorts | undefined

/**
 * briefing 的运行时出口（§4.1.17 / §4.1.19 / §4.1.20.6）：平台自动装配按 manifest 的
 * `runtime.configure` 调一次，只收统一 `CapabilityRuntimePorts`（按用到的字段收窄）。
 *
 * 现状（2026-12-21）：日报服务装配（`createDailyBriefingService` 等）仍由产品
 * `intelligenceModule.ts` 构造、产品 `bootstrap.ts` 直调 `registerDailyBriefingIpc` /
 * `wireDailyBriefingJobs`。整段搬进本函数需要六家读口（data-sources / event-watch /
 * sentiment / derivatives / funds-ledger / market-watch / macro-research，见 README
 * 「仍留产品侧」）；搬齐后本函数用 `ports.dataDir` + `ports.readPorts.get(...)` 自建服务，
 * 再经 `ports.ipc.register` / `ports.jobRuntime` / `onSettingsCommitted` 接线，产品侧那段
 * 装配同笔删除。在那之前这里只登记统一端口并绑定 briefing 自己的读口（`briefingReadPorts`）。
 */
export function configureBriefingRuntime(ports: BriefingRuntimePorts | undefined): void {
  configuredRuntime = ports
  configureBriefingReadPorts(ports === undefined ? undefined : { readPorts: ports.readPorts })
}

export function briefingRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

/** 已配置的平台端口（未配置返回 undefined）；同包只读取端口，不自己配置。 */
export function configuredBriefingRuntime(): BriefingRuntimePorts | undefined {
  return configuredRuntime
}
