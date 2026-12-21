import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildPlatformCapabilityCatalog } from '@platform/ai/product-tools'

/**
 * 旁路生成物与源的一致性（Chief 2026-12-11 第四条守卫）：
 * 「数据常识」写进每个 bot 的 instructions，它的事实来自 `build/dsh-roles.json`，
 * 而那份文件是**生成**的。手改生成物不改源，这里就红——否则模型读到的是一份没人维护的清单。
 *
 * 生成入口：`pnpm generate:dsh-roles`（pretest / prebuild / predev 都会跑）。
 */
const allIntelligenceAgentCapabilities = buildPlatformCapabilityCatalog({ productId: 'market-intelligence' })

type GeneratedCapability = { id: string; title: Record<string, string>; required: string[]; outputs: string[] }

const propertyKeys = (schema: unknown): string[] => {
  const properties = (schema as { properties?: Record<string, unknown> } | undefined)?.properties
  return properties === undefined ? [] : Object.keys(properties)
}
const requiredKeys = (schema: unknown): string[] => {
  const required = (schema as { required?: unknown } | undefined)?.required
  return Array.isArray(required) ? required.filter((value): value is string => typeof value === 'string') : []
}

describe('旁路生成物（数据常识的事实来源）', () => {
  it('与能力目录逐条一致：手改生成物而不改源即红', () => {
    const file = join(process.cwd(), 'build', 'dsh-roles.json')
    const raw = readFileSync(file, 'utf8')
    const generated = (JSON.parse(raw) as { capabilities?: GeneratedCapability[] }).capabilities
    expect(generated, '生成物里没有 capabilities：先跑 pnpm generate:dsh-roles').toBeDefined()
    const expected = allIntelligenceAgentCapabilities
      .filter((capability) => capability.kind === 'read')
      .map((capability) => ({
        id: capability.id,
        title: { ...capability.title },
        required: requiredKeys(capability.inputSchema),
        outputs: propertyKeys(capability.outputSchema)
      }))
    expect(generated).toEqual(expected)
  })
})
