import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import { createCoreIndicatorSourcePrefsStore } from '../application/coreIndicatorSourcePrefsStore'
import { registerCoreIndicatorSourcePrefsIpc } from './registerCoreIndicatorSourcePrefsIpc'

/**
 * macro-research 声明 IPC 中属本能力自注册的部分（核心指标「指标 × 源」偏好读写）。
 * 产品旧装配与统一 `CapabilityRuntimePorts` 路径都从 `ports.ipc.register` 走。
 */
export type MacroResearchIpcPorts = Readonly<{
  productId: string
  dataDir: string
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
}>

let registeredRegistrar: object | undefined

export function configureMacroResearchIpc(ports: MacroResearchIpcPorts): void {
  const register = ports.ipc?.register
  if (register === undefined) return
  if (registeredRegistrar === register) return
  registeredRegistrar = register
  registerCoreIndicatorSourcePrefsIpc(
    ports.productId,
    register,
    createCoreIndicatorSourcePrefsStore(join(ports.dataDir, 'intelligence-core-indicator-sources.json'))
  )
}
