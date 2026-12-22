import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { registerAnalysisRepository } from '@platform/ai/analysis-run/store/analysisRepositoryRuntime'
import { analysisRunStallPolicy } from '@platform/ai/analysis-run/run/staleness'
import { registerAgentHallWorkLogWiring } from '@platform/agent-hall/runtime/workLogWiring'

/** 殿活动条需要的 AR 运行状态读口（由产品工厂交回的 repository 提供）。 */
type AnalysisRunStatusReader = Readonly<{
  getRun?: (runId: string) => Readonly<{ status: string }> | undefined
}>

/**
 * 平台 AR 运行时装配口（§4.1.20.6）：
 * 产品 catalog 在模块加载时登记工厂（含产品身份、策略与 AR IPC 回调），平台装配在能力 configure
 * 完成后用自己的 `CapabilityRuntimePorts` 调用它，负责登记 `analysisRepository`、AR IPC 与释放。
 */
export type PlatformAnalysisRuntimeHandle<TRuntime = unknown> = Readonly<{
  runtime: TRuntime
  repository: unknown
  registerIpc?: (register: ProductIpcRegistrar) => void
  dispose?: () => void
}>

export type PlatformAnalysisRuntimeFactory = (
  ports: CapabilityRuntimePorts
) => PlatformAnalysisRuntimeHandle | undefined

let factory: PlatformAnalysisRuntimeFactory | undefined
let current: PlatformAnalysisRuntimeHandle | undefined

export function registerPlatformAnalysisRuntimeFactory(next: PlatformAnalysisRuntimeFactory | undefined): void {
  factory = next
}

export function currentPlatformAnalysisRuntime<TRuntime = unknown>(): PlatformAnalysisRuntimeHandle<TRuntime> | undefined {
  return current as PlatformAnalysisRuntimeHandle<TRuntime> | undefined
}

/** 平台装配在能力全部 configure 后调用一次；幂等（同一装配周期只建一份）。 */
export function configurePlatformAnalysisRuntime(ports: CapabilityRuntimePorts): void {
  if (factory === undefined || current !== undefined) return
  const handle = factory(ports)
  if (handle === undefined) return
  registerAnalysisRepository(handle.repository as never)
  // 殿的两处实时接线（写者叫醒 + 进程内活动）：平台机制，在统一装配里接一次，
  // 阈值与运行状态读口由平台/工厂交回的 repository 注入；configure 本身幂等，不会重复登记。
  const repository = handle.repository as AnalysisRunStatusReader | undefined
  registerAgentHallWorkLogWiring({
    stalledAfterMs: analysisRunStallPolicy.stalledAfterMs,
    getRun: (runId) => repository?.getRun?.(runId)
  })
  handle.registerIpc?.(ports.ipc.register)
  current = handle
  ports.registerDisposer?.(() => {
    handle.dispose?.()
    if (current === handle) current = undefined
  })
}

export function resetPlatformAnalysisRuntimeForTests(): void {
  current = undefined
}
