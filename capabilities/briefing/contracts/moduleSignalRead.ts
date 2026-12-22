import { isModuleSignalRead as isSharedModuleSignalRead, isSignalWindow } from '@capabilities/shared-contracts'
import type {
  ModuleSignalRead as SharedModuleSignalRead,
  SignalWithWindow as SharedSignalWithWindow
} from '@capabilities/shared-contracts'

import { isModuleSignal, type ModuleSignalModuleId } from './moduleSignal'

/**
 * 信号读形状的**产品入口**（S3）：类型、失败码、策略、判定与重试规则全在
 * `capabilities/shared-contracts/moduleSignalRead.ts`，全仓只一份定义；这里只做窄化与旧路径转发，
 * 调用点这一轮一行不改。C8 删旧时删本文件。
 *
 * 窄化是因为产品侧的 `ModuleSignal` 带着模块闭集（`moduleIds` 是产品知识，不进共享契约）；
 * 转换器 `toModuleSignalRead` 也要用产品侧的 `isModuleSignal` 判闭集，所以它留在产品侧。
 */
export type ModuleSignalRead = SharedModuleSignalRead<ModuleSignalModuleId>
export type SignalWithWindow = SharedSignalWithWindow<ModuleSignalModuleId>
export type { ModuleSignalReadFailureCode } from '@capabilities/shared-contracts'
export {
  isModuleSignalReadRetryable,
  moduleSignalReadCopyKey,
  moduleSignalReadPolicy,
  moduleSignalsOf
} from '@capabilities/shared-contracts'
export { isSignalWindow }

/** 形状判定与共享契约同一份；这里只把结果窄到产品的模块闭集（闭集由 `isModuleSignal` 管）。 */
export function isModuleSignalRead(value: unknown): value is ModuleSignalRead {
  return isSharedModuleSignalRead(value)
}

/**
 * Turns whatever came back into a read, counting the entries this version cannot render.
 *
 * One implementation for both sides of the bridge: the main process and the renderer used to run the
 * same filter twice, so a shape one accepted could become a chip with half its numbers on the other.
 */
export function toModuleSignalRead(value: unknown): ModuleSignalRead {
  if (!Array.isArray(value)) return { state: 'unavailable', failureCode: 'contract-invalid' }
  const signals: SignalWithWindow[] = []
  let droppedInvalid = 0
  for (const entry of value) {
    const candidate = entry as { signal?: unknown; window?: unknown } | undefined
    if (isModuleSignal(candidate?.signal) && isSignalWindow(candidate?.window)) {
      signals.push(entry as SignalWithWindow)
    } else {
      droppedInvalid += 1
    }
  }
  // Nothing readable and something dropped is not a quiet market: it is an answer we cannot read.
  if (signals.length === 0 && droppedInvalid > 0) return { state: 'unavailable', failureCode: 'contract-invalid' }
  return { state: 'available', signals: Object.freeze(signals), droppedInvalid }
}
