/**
 * 平台自动装配消费的能力安装清单（§4.1.17 / §4.1.19）。
 *
 * 生成物 `capabilities/generated/capabilityAssembly.ts` 只提供各能力的运行时配置入口与身份；
 * 平台按 `product.manifest.capabilities` 过滤后调用，不静态 import 任何能力或产品。
 */
export type CapabilityRuntimeConfigurator = (...args: never[]) => void

export type CapabilityAssemblyEntry = Readonly<{
  capabilityId: string
  kind?: 'common'
  reads?: readonly string[]
  jobIds?: readonly string[]
  ipcChannels?: readonly string[]
  configureRuntime?: CapabilityRuntimeConfigurator
}>

export type CapabilityReadPortsEntry = Readonly<{
  capabilityId: string
  readPorts: unknown
}>

export function enabledCapabilityEntries(
  entries: readonly CapabilityAssemblyEntry[],
  enabled: readonly string[]
): readonly CapabilityAssemblyEntry[] {
  const wanted = new Set(enabled)
  return entries.filter((entry) => wanted.has(entry.capabilityId))
}

/**
 * 按启用能力调用各能力的 `configure<Capability>Runtime(ports)`；
 * 未声明 runtime 的能力跳过。返回实际配置的能力 id（供启动日志/守卫使用）。
 */
export function configureCapabilityRuntimes(
  entries: readonly CapabilityAssemblyEntry[],
  enabled: readonly string[],
  ports: unknown
): readonly string[] {
  const configured: string[] = []
  for (const entry of enabledCapabilityEntries(entries, enabled)) {
    if (entry.configureRuntime === undefined) continue
    ;(entry.configureRuntime as (ports: unknown) => void)(ports)
    configured.push(entry.capabilityId)
  }
  return configured
}
