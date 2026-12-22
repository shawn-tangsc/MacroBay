import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import { guardProductToolOutput } from '@platform/ai/product-tools/sensitiveDataGuard'
import { validateCapabilityInput, type CapabilityActionRules } from '@platform/ai/product-tools/strictInputGuard'

/**
 * intelligence 的 agent 工具平台签名入口共用的守卫：输入校验 → handler → 输出脱敏。
 *
 * 产品旧 `wrapProductToolHandler` 随工具迁到能力包后，这条链必须在能力侧保住（§4.1.20）：
 * 非法入参要抛 `ProductToolGuardError`，handler 异常统一成固定文案，输出再过敏感数据守卫。
 */
export async function guardedIntelligenceTool(
  input: unknown,
  schema: Record<string, unknown>,
  actionRules: CapabilityActionRules | undefined,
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
