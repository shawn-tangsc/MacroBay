import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'

import { searchReleaseValueInputSchema } from './releaseLookupSchemas'
import { handleSearchReleaseValue, type SearchReleaseValueDeps } from './searchReleaseValueHandler'

/**
 * `search_release_value` 的平台签名 handler（manifest `entrypoints[].handler` 指向这里）。
 *
 * 联网 hooks 与联网设置读口由产品装配经 `setSearchReleaseValueToolDeps` 绑一次；未绑定时
 * fail-closed 报具名错误，不假装「网上没有」。
 */
let boundDeps: SearchReleaseValueDeps | undefined

export function setSearchReleaseValueToolDeps(deps: SearchReleaseValueDeps | undefined): void {
  boundDeps = deps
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
