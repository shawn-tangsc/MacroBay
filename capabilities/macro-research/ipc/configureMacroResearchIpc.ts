import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { createCoreIndicatorSourcePrefsStore } from '../application/coreIndicatorSourcePrefsStore'
import type { ManualMacroReads } from '../jobs/manualMacroRead'
import { registerCoreIndicatorSourcePrefsIpc } from './registerCoreIndicatorSourcePrefsIpc'
import { registerManualMacroIpc } from './registerManualMacroIpc'

/**
 * macro-research 声明 IPC 在能力侧的自注册：核心指标「指标 × 源」偏好读写，以及宏观抽屉
 * 三条手工解读/推送方法。统一路径经 `ports.ipc.register`，`manualMacroReads` 由统一端口或
 * 能力 `createManualMacroReadsFor` 的装配处注入。
 */
export type MacroResearchIpcPorts = Readonly<{
  productId: string
  dataDir: string
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  manualMacroReads?: ManualMacroReads
}>

let registeredRegistrar: object | undefined
let registeredManualMacroRegistrar: object | undefined
let platformPorts: Readonly<{ productId: string; register: ProductIpcRegistrar; dataDir: string }> | undefined
let manualMacroReads: ManualMacroReads | undefined

function registerManualMacroIfReady(): void {
  if (platformPorts === undefined || manualMacroReads === undefined) return
  if (registeredManualMacroRegistrar === platformPorts.register) return
  registeredManualMacroRegistrar = platformPorts.register
  registerManualMacroIpc(platformPorts.productId, platformPorts.register, manualMacroReads)
}

/** 由能力装配处（产品 bootstrap 仍调用的 `createManualMacroReadsFor`）晚绑定手工宏观读口。 */
export function setMacroResearchManualMacroReads(reads: ManualMacroReads | undefined): void {
  manualMacroReads = reads
  registerManualMacroIfReady()
}

export function configureMacroResearchIpc(ports: MacroResearchIpcPorts): void {
  if (ports.manualMacroReads !== undefined) manualMacroReads = ports.manualMacroReads
  const register = ports.ipc?.register
  if (register === undefined) return
  platformPorts = { productId: ports.productId, register, dataDir: ports.dataDir }
  if (registeredRegistrar !== register) {
    registeredRegistrar = register
    registerCoreIndicatorSourcePrefsIpc(
      ports.productId,
      register,
      createCoreIndicatorSourcePrefsStore(join(ports.dataDir, 'intelligence-core-indicator-sources.json'))
    )
  }
  registerManualMacroIfReady()
}
