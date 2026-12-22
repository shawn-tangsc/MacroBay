import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { normalizeDailyBriefingAiSettings } from '@capabilities/briefing/browser'

import { searchReleaseValueInputSchema } from './releaseLookupSchemas'
import {
  handleSearchReleaseValue,
  type SearchReleaseValueDeps
} from './searchReleaseValueHandler'
import type { ReleaseValueLookupHooks, ReleaseValueLookupSettingsView } from '../release-lookup/releaseValueLookupPort'

/**
 * `search_release_value` 的平台签名 handler（manifest `entrypoints[].handler` 指向这里）。
 *
 * 依赖从统一端口取：`ports.webSearch` 作联网 hooks，`ports.dataDir` 下的
 * `daily-briefing-settings.json` 作联网开关/授权视图；未绑定时 fail-closed 报具名错误。
 */
let boundDeps: SearchReleaseValueDeps | undefined

export function setSearchReleaseValueToolDeps(deps: SearchReleaseValueDeps | undefined): void {
  boundDeps = deps
}

/** 从统一端口构造检索依赖；`webSearch` 缺省时 hooks 为空，工具回答 `no-means`。 */
export function searchReleaseValueDepsOfPorts(ports: Readonly<{
  webSearch?: CapabilityRuntimePorts['webSearch']
  dataDir?: CapabilityRuntimePorts['dataDir']
}>): SearchReleaseValueDeps {
  const web = ports.webSearch as (CapabilityRuntimePorts['webSearch'] & {
    fetchUrls?: ReleaseValueLookupHooks['fetchUrls']
  }) | undefined
  const hooks: ReleaseValueLookupHooks | undefined = web === undefined
    ? undefined
    : {
        ...(web.searchWeb === undefined ? {} : { searchWeb: web.searchWeb }),
        ...(web.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: web.isWebSearchProviderReady }),
        ...(web.fetchUrls === undefined ? {} : { fetchUrls: web.fetchUrls })
      }
  const dataDir = ports.dataDir
  const getSettingsView = async (): Promise<ReleaseValueLookupSettingsView> => {
    if (dataDir === undefined) return { settings: { webSearchEnabled: false } }
    try {
      const raw = await readFile(join(dataDir, 'daily-briefing-settings.json'), 'utf8')
      const parsed = JSON.parse(raw) as Partial<{ webSearchEnabled: boolean; webSearchAuthorizedAt: string }>
      const settings = normalizeDailyBriefingAiSettings(parsed)
      return {
        settings: {
          webSearchEnabled: settings.webSearchEnabled,
          ...(settings.webSearchAuthorizedAt === undefined ? {} : { webSearchAuthorizedAt: settings.webSearchAuthorizedAt })
        }
      }
    } catch {
      return { settings: { webSearchEnabled: false } }
    }
  }
  return { hooks, getSettingsView }
}

export async function handleSearchReleaseValueTool(
  input: unknown,
  _context?: ToolCallContext
): Promise<unknown> {
  if (boundDeps === undefined) {
    throw new ProductToolGuardError('handler-error', 'search-release-value-tool-unconfigured')
  }
  const validation = validateCapabilityInput(input, searchReleaseValueInputSchema)
  if (!validation.ok) throw new ProductToolGuardError(validation.code, validation.message)
  let output: unknown
  try {
    output = await handleSearchReleaseValue(input, boundDeps)
  } catch (error) {
    if (error instanceof ProductToolGuardError) throw error
    throw new ProductToolGuardError('handler-error', 'Tool execution failed.')
  }
  return guardProductToolOutput(output)
}
