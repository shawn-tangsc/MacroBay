/**
 * 市场状态信号沿用的共享形状：类型来自 `@capabilities/shared-contracts`，
 * 模块 id 按其它 producer 同一份闭集收窄（`ModuleSignalModuleId` 仍归 briefing 的 moduleSignal 契约）。
 */
import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type {
  ModuleSignal as SharedModuleSignal,
  ModuleSignalQuery as SharedModuleSignalQuery
} from '@capabilities/shared-contracts'

export type ModuleSignal = SharedModuleSignal<ModuleSignalModuleId>
export type ModuleSignalQuery = SharedModuleSignalQuery<ModuleSignalModuleId>
