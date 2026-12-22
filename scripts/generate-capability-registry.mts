import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateCapabilityRegistry } from '../platform/capability-registry/generate'
import { CapabilityRegistryValidationError } from '../platform/capability-registry/validate'

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function main(): Promise<void> {
  const result = await generateCapabilityRegistry({ workspaceRoot })
  if (!result.changed) {
    console.log(`capability registry unchanged (${result.capabilityIds.join(', ')})`)
    return
  }
  console.log(
    `capability registry written: capabilities/generated/capabilityRegistry.ts, capabilities/generated/capabilitySettingsLoaders.ts, capabilities/generated/capabilitySurfaceLoaders.ts, capabilities/generated/capabilityWindowLoaders.ts, capabilities/generated/capabilityWorkLogActors.ts, capabilities/generated/capabilityAnalysisHooks.ts, capabilities/generated/analysisHooksSwitches.ts, capabilities/generated/capabilityAnalysisRoleProjection.ts, capabilities/generated/sourceRegistry.ts, capabilities/generated/capabilityTools.ts, capabilityAssembly.ts, capabilityReadPorts.ts (${result.capabilityIds.join(', ')})`
  )
}

void main().catch((error: unknown) => {
  if (error instanceof CapabilityRegistryValidationError) {
    console.error(error.message)
    process.exit(1)
  }
  console.error(error)
  process.exit(1)
})
