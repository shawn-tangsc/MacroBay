import type { CapabilityReadPortLookup } from '@platform/capability-registry/runtimePorts'

let configuredLookup: CapabilityReadPortLookup | undefined

/** 统一 `CapabilityRuntimePorts.readPorts` 的查找口（晚绑定：configure 时保存，调用时现取各能力读口）。 */
export function configureMarketWatchReadPortLookup(next: CapabilityReadPortLookup | undefined): void {
  configuredLookup = next
}

export function configuredMarketWatchReadPortLookup(): CapabilityReadPortLookup | undefined {
  return configuredLookup
}
