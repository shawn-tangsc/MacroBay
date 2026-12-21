import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'

import { handleGetCrossAssetSnapshot, crossAssetSnapshotTool } from './crossAssetSnapshotTool'
import { handleConfigureCrossAssetInterface, type CrossAssetWriteHandlerDeps } from './crossAssetWriteHandlers'
import { configureCrossAssetInterfaceActionRules, configureCrossAssetInterfaceTool } from './crossAssetWriteTool'
import { handleGetMarketAnalysisContext, marketAnalysisContextTool } from './marketAnalysisContextTool'

/**
 * market-watch 三个 agent 工具的平台签名入口（§4.1.20：manifest `entrypoints[].handler` 指向这里）。
 *
 * 产品旧 `wrapProductToolHandler`（输入校验 → handler → 输出脱敏）与依赖注入一起迁到能力包：
 * - 读工具的读口绑定仍由产品装配调用原有 setter（`setMarketAnalysisContextToolReader` /
 *   `setCrossAssetSnapshotToolPort`）完成；
 * - 写工具的跨资产动作端口与审计由 `setConfigureCrossAssetWriteToolDeps` 绑一次；未绑定 fail-closed。
 * 旧 handler（带 deps 参数）保留给过渡壳与既有用例。
 */
let boundWriteDeps: CrossAssetWriteHandlerDeps | undefined

export function setConfigureCrossAssetWriteToolDeps(deps: CrossAssetWriteHandlerDeps | undefined): void {
  boundWriteDeps = deps
}

async function guarded(
  input: unknown,
  schema: Record<string, unknown>,
  actionRules: Parameters<typeof validateCapabilityInput>[2],
  run: () => Promise<unknown>
): Promise<unknown> {
  const validation = validateCapabilityInput(input, schema, actionRules)
  if (!validation.ok) throw new ProductToolGuardError(validation.code, validation.message)
  let output: unknown
  try {
    output = await run()
  } catch (error) {
    if (error instanceof ProductToolGuardError) throw error
    throw new ProductToolGuardError('handler-error', 'Tool execution failed.')
  }
  return guardProductToolOutput(output)
}

export async function handleGetMarketAnalysisContextTool(
  input: unknown,
  _context?: ToolCallContext
): Promise<unknown> {
  return guarded(input, marketAnalysisContextTool.inputSchema, undefined,
    () => handleGetMarketAnalysisContext(input))
}

export async function handleGetCrossAssetSnapshotTool(
  input: unknown,
  _context?: ToolCallContext
): Promise<unknown> {
  return guarded(input, crossAssetSnapshotTool.inputSchema, undefined,
    () => handleGetCrossAssetSnapshot(input))
}

export async function handleConfigureCrossAssetInterfaceTool(
  input: unknown,
  context: ToolCallContext
): Promise<unknown> {
  const deps = boundWriteDeps
  if (deps === undefined) throw new ProductToolGuardError('handler-error', 'cross-asset-write-tool-unconfigured')
  return guarded(
    input,
    configureCrossAssetInterfaceTool.inputSchema,
    configureCrossAssetInterfaceActionRules.configure_cross_asset_interface,
    () => handleConfigureCrossAssetInterface(input, deps, context)
  )
}
