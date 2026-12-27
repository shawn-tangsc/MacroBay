import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { registerCapabilityQuerySignalProducer } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'

import {
  configureDerivativesRuntime as configureDerivativesRuntimeCore,
  type DerivativesLegacyRuntimePorts,
  type DerivativesRuntimePorts
} from '../analysis/positioningSnapshot'
import { configureDerivativesReadPorts } from '../public-query/derivativesReadPorts'
import { createDerivativesOwnedReadPorts } from '../public-query/derivativesOwnedReadPorts'
import { configurePositioningTriggerStateGate } from '../signals/positioningTriggerStateGate'

/**
 * derivatives 的生产装配入口（manifest `runtime.configure` 指向 `./index.ts` 的 `configureDerivativesRuntime`）。
 *
 * 与 `analysis/positioningSnapshot.ts` 里的运行时核心分开，是为了让渲染层闭包（经
 * `analysis/hooks.ts` 引到 `positioningSnapshot.ts`）不碰到 `node:path`/`node:fs`/`node:sqlite`：
 * 本文件在统一端口下按 `ports.dataDir` / `ports.platformFetch` 自建本能力读口（合约拥挤度三项、
 * 驾驶舱读数与抽屉三块、合约拥挤度快照），跨能力只走 `ports.readPorts`；旧形端口（测试/过渡）
 * 原样交给核心，不建存储。
 */
export type DerivativesPlatformRuntimePorts = DerivativesRuntimePorts
  & Partial<Pick<CapabilityRuntimePorts, 'dataDir' | 'platformFetch' | 'notifications' | 'getTimeZone' | 'jobRuntime'>>

export function configureDerivativesRuntime(
  ports: DerivativesPlatformRuntimePorts | DerivativesLegacyRuntimePorts | undefined
): void {
  if (ports === undefined) {
    configurePositioningTriggerStateGate(undefined)
    configureDerivativesRuntimeCore(undefined)
    return
  }
  if (!('readPorts' in ports)) {
    configurePositioningTriggerStateGate(undefined)
    configureDerivativesRuntimeCore(ports)
    return
  }
  configureDerivativesRuntimeCore(ports)
  if (ports.dataDir === undefined || ports.platformFetch === undefined) return
  const owned = createDerivativesOwnedReadPorts({
    dataDir: ports.dataDir,
    platformFetch: ports.platformFetch,
    readPorts: ports.readPorts,
    ...(ports.jobRuntime === undefined ? {} : { jobRuntime: ports.jobRuntime }),
    ...(ports.notifications === undefined ? {} : { notifications: ports.notifications }),
    ...(ports.getTimeZone === undefined ? {} : { getTimeZone: ports.getTimeZone }),
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
  configureDerivativesReadPorts(owned)
  // 确认规则（oi-flush / funding-sign-flip）在 macro-research 侧构造 producer；把同一份持续状态
  // 签名 store 与仓位档读法登记到共享 gate，让确认规则与先行触发共用「同状态不重发」判据。
  if (owned.positioningTriggerStateGate !== undefined) {
    configurePositioningTriggerStateGate(owned.positioningTriggerStateGate)
  }
  // 戌狗先行触发的查询 producer：注册到平台查询分发，走既有 15 分钟信号扫描（调模型 + 推送）。
  if (owned.positioningSignals !== undefined) {
    registerCapabilityQuerySignalProducer('derivatives', owned.positioningSignals)
  }
  // 启动时对一次源开关：挂上三条采集作业（关掉的不挂、摘掉）。与旧装配根同一位置。
  void owned.syncFuturesCrowdingSchedules?.()
  // X5/X6：15 分钟触发与日常读数作业，按源开关挂 / 摘。
  void owned.syncPositioningSignalSchedules?.()
}
